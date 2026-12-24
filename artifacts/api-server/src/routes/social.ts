import { Router, type IRouter, type Response } from "express";
import {
  ResolveSocialShareBody,
  ResolveSocialShareResponse,
} from "@workspace/api-zod";
import type { ErrorResponse, SocialShareResolution } from "@workspace/api-zod";
import { logger } from "../lib/logger";
import { Readable, pipeline } from "node:stream";

const router: IRouter = Router();
const xVideoUrlCache = new Map<string, { url: string; expiresAt: number }>();
const xVideoUrlRequests = new Map<string, Promise<string | null>>();

router.get("/social/x-media/:statusId", async (req, res) => {
  const statusId = req.params.statusId;
  if (!/^\d+$/.test(statusId)) {
    return sendError(res, 400, "Invalid X status ID.");
  }

  const directUrl = await fetchXDirectVideoUrl(statusId);
  if (!directUrl) {
    return sendError(res, 422, "This X post does not contain a playable video.");
  }

  try {
    const upstreamHeaders = new Headers();
    if (typeof req.headers.range === "string") {
      upstreamHeaders.set("range", req.headers.range);
    }

    const upstream = await fetch(directUrl, {
      headers: upstreamHeaders,
    });
    if (!upstream.ok || !upstream.body) {
      return sendError(res, 502, "The X video could not be loaded.");
    }

    res.status(upstream.status);
    for (const header of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
      "cache-control",
    ]) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.setHeader("accept-ranges", "bytes");

    if (req.method === "HEAD") {
      upstream.body.cancel();
      return res.end();
    }

    const mediaStream = Readable.fromWeb(upstream.body);
    res.once("close", () => mediaStream.destroy());
    return pipeline(mediaStream, res, (error) => {
      if (error && !res.destroyed) {
        logger.warn({ err: error, statusId }, "X video proxy stream interrupted");
      }
    });
  } catch (error) {
    logger.warn({ err: error, statusId }, "X video proxy failed");
    return sendError(res, 502, "The X video could not be loaded.");
  }
});
const instagramOrigin = "https://www.instagram.com";
const tiktokOrigin = "https://www.tiktok.com";
const instagramHosts = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);
const tiktokHosts = new Set([
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
]);
const youtubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
]);
const xHosts = new Set(["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"]);
const instagramPostPath = /^\/(p|reel|tv)\/([A-Za-z0-9_-]+)\/?$/;
const tiktokPostPath = /^\/(@[A-Za-z0-9._-]+)\/video\/(\d+)\/?$/;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const maxRedirects = 5;

router.post("/social/share/resolve", async (req, res) => {
  const parsedBody = ResolveSocialShareBody.safeParse(req.body);
  if (!parsedBody.success) {
    return sendError(res, 400, "Provide a valid social media share URL.");
  }

  let shareUrl: URL;
  try {
    shareUrl = new URL(parsedBody.data.url);
  } catch {
    return sendError(res, 400, "Provide a valid social media share URL.");
  }

  if (
    shareUrl.protocol !== "https:" ||
    shareUrl.port ||
    shareUrl.username ||
    shareUrl.password
  ) {
    return sendError(
      res,
      400,
      "Only secure public social media URLs can be resolved.",
    );
  }

  const host = shareUrl.hostname.toLowerCase();
  const instagramMatch = instagramHosts.has(host)
    ? shareUrl.pathname.match(/^\/share\/([A-Za-z0-9_-]{1,128})\/?$/)
    : null;
  if (instagramMatch) {
    return resolveRedirect(
      new URL(
        `/share/${encodeURIComponent(instagramMatch[1])}/`,
        instagramOrigin,
      ),
      "instagram",
      res,
    );
  }

  const tiktokShortHost = host === "vm.tiktok.com" || host === "vt.tiktok.com";
  const tiktokMatch = tiktokShortHost
    ? shareUrl.pathname.match(/^\/([A-Za-z0-9_-]{1,64})\/?$/)
    : tiktokHosts.has(host)
      ? shareUrl.pathname.match(/^\/t\/([A-Za-z0-9_-]{1,64})\/?$/)
      : null;
  if (tiktokMatch) {
    const target = tiktokShortHost
      ? new URL(shareUrl.pathname, `https://${host}`)
      : new URL(`/t/${encodeURIComponent(tiktokMatch[1])}/`, tiktokOrigin);
    return resolveRedirect(target, "tiktok", res);
  }

  if (youtubeHosts.has(host)) {
    const youtubeShareMatch = shareUrl.pathname.match(
      /^\/share\/([A-Za-z0-9_-]{6,20})\/?$/,
    );
    if (youtubeShareMatch) {
      return res.json(
        ResolveSocialShareResponse.parse(
          createResolution("youtube", youtubeShareMatch[1]),
        ),
      );
    }
  }

  if (xHosts.has(host)) {
    const xStatusMatch = shareUrl.pathname.match(
      /^\/[^/]+\/status\/(\d+)/,
    );
    if (xStatusMatch) {
      return resolveXVideo(xStatusMatch[1], shareUrl.href, res);
    }
  }

  return sendError(
    res,
    400,
    "Supported share links are Instagram /share/, TikTok short links, YouTube /share/, and X/Twitter status URLs.",
  );
});

async function resolveXVideo(
  statusId: string,
  originalUrl: string,
  res: Response,
) {
  const directUrl = await fetchXDirectVideoUrl(statusId);
  if (directUrl) {
    const resolution: SocialShareResolution = {
      platform: "x",
      canonicalUrl: originalUrl,
      embedUrl: `/api/social/x-media/${encodeURIComponent(statusId)}`,
    };
    return res.json(ResolveSocialShareResponse.parse(resolution));
  }
  return sendError(res, 422, "This X post does not contain a playable video.");
}

async function fetchXDirectVideoUrl(statusId: string): Promise<string | null> {
  const cached = xVideoUrlCache.get(statusId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const pending = xVideoUrlRequests.get(statusId);
  if (pending) return pending;

  const request = fetchXDirectVideoUrlUncached(statusId);
  xVideoUrlRequests.set(statusId, request);
  try {
    const url = await request;
    if (url) {
      xVideoUrlCache.set(statusId, {
        url,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
    }
    return url;
  } finally {
    xVideoUrlRequests.delete(statusId);
  }
}

async function fetchXDirectVideoUrlUncached(statusId: string): Promise<string | null> {
  try {
    const response = await fetch(
      `https://api.fxtwitter.com/status/${encodeURIComponent(statusId)}`,
      {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) return null;

    const data = await response.json() as {
      tweet?: {
        media?: {
          videos?: Array<{ url?: string }>;
        };
      };
    };
    const videos = data?.tweet?.media?.videos;
    const rawUrl = Array.isArray(videos) ? videos[0]?.url : null;
    if (typeof rawUrl !== "string") return null;
    const videoUrl = new URL(rawUrl);
    return videoUrl.protocol === "https:" && videoUrl.hostname === "video.twimg.com"
      ? videoUrl.href
      : null;
  } catch (error) {
    logger.warn({ err: error, statusId }, "X video URL resolution failed");
    return null;
  }
}

async function resolveRedirect(
  initialUrl: URL,
  platform: "instagram" | "tiktok",
  res: Response,
) {
  const allowedOrigins =
    platform === "instagram"
      ? new Set([
          instagramOrigin,
          "https://instagram.com",
          "https://m.instagram.com",
        ])
      : new Set([
          tiktokOrigin,
          "https://tiktok.com",
          "https://m.tiktok.com",
          "https://vm.tiktok.com",
          "https://vt.tiktok.com",
        ]);
  const timeoutSignal = AbortSignal.timeout(10_000);
  let target = initialUrl;

  try {
    for (
      let redirectCount = 0;
      redirectCount < maxRedirects;
      redirectCount += 1
    ) {
      const response = await fetch(target, {
        redirect: "manual",
        signal: timeoutSignal,
      });
      const location = response.headers.get("location");
      await response.body?.cancel();

      if (response.status === 429 || response.status >= 500) {
        return sendError(
          res,
          502,
          "The social media provider is temporarily unavailable. Try again.",
        );
      }

      if (!redirectStatuses.has(response.status) || !location) {
        return sendError(
          res,
          422,
          "The social media link did not resolve to a public post.",
        );
      }

      const next = new URL(location, target);
      if (!allowedOrigins.has(next.origin)) {
        return sendError(
          res,
          502,
          "The share link redirected to an unsupported address.",
        );
      }

      const resolution = resolutionFromPostUrl(next, platform);
      if (resolution) {
        return res.json(ResolveSocialShareResponse.parse(resolution));
      }

      target = next;
    }

    return sendError(
      res,
      422,
      "The social media link did not resolve to a public post.",
    );
  } catch (error) {
    logger.warn({ err: error, platform }, "Social share URL resolution failed");
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return sendError(
      res,
      timedOut ? 504 : 502,
      timedOut
        ? "The social media provider did not respond in time. Try again."
        : "The social media link could not be resolved right now. Try again.",
    );
  }
}

function resolutionFromPostUrl(
  url: URL,
  platform: "instagram" | "tiktok",
): SocialShareResolution | null {
  if (platform === "instagram") {
    const match = url.pathname.match(instagramPostPath);
    if (!match) return null;
    const canonicalUrl = `${instagramOrigin}/${match[1]}/${match[2]}/`;
    return createResolution(platform, match[2], canonicalUrl);
  }

  const match = url.pathname.match(tiktokPostPath);
  if (!match) return null;
  const canonicalUrl = `${tiktokOrigin}/${match[1]}/video/${match[2]}/`;
  return {
    platform,
    canonicalUrl,
    embedUrl: `${tiktokOrigin}/player/v1/${match[2]}?music_info=1&description=1`,
  };
}

function createResolution(
  platform: "instagram" | "tiktok" | "youtube",
  id: string,
  canonicalUrl = `${platform === "youtube" ? "https://www.youtube.com/watch?v=" : `${instagramOrigin}/`}${id}`,
): SocialShareResolution {
  if (platform === "youtube") {
    return {
      platform,
      canonicalUrl,
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?controls=1&rel=0`,
    };
  }

  return {
    platform,
    canonicalUrl,
    embedUrl: `${canonicalUrl}embed/`,
  };
}

function sendError(res: Response, status: number, message: string) {
  const body: ErrorResponse = { message };
  return res.status(status).json(body);
}

export default router;
