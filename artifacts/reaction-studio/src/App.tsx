import { useCallback, useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Camera, CircleHelp, Clapperboard, Download, Film,
  FileVideo, Info, Link2, LockKeyhole, Pause, Play, Plus, RotateCcw,
  Scissors, Settings2, Smartphone, Square, X,
} from 'lucide-react';
import { resolveSocialShare } from '@workspace/api-client-react';

type SourceKind = 'file' | 'url';
type LayoutMode = 'pip' | 'stack';
type SourceClip = {
  id: string;
  name: string;
  url: string;
  duration: number;
  startTime: number;
  endTime: number;
};

const fmt = (seconds: number) => {
  if (!Number.isFinite(seconds)) return '00:00.0';
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
};

const toTimeInput = (seconds: number) => Math.max(0, seconds).toFixed(1);

function App() {
  const sourceVideoRef = useRef<HTMLVideoElement>(null);
  const preloadVideoRef = useRef<HTMLVideoElement>(null);
  const preloadedUrlRef = useRef('');
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const compositeStreamRef = useRef<MediaStream | null>(null);
  const capturedSourceStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const animationRef = useRef<number>(0);
  const sourceDragRef = useRef<{
    pointerId: number;
    target: 'source' | 'camera' | 'split';
    startX: number;
    startY: number;
    sourceOffsetX: number;
    sourceOffsetY: number;
    cameraOffsetX: number;
    cameraOffsetY: number;
    splitRatio: number;
  } | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceAudioNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const sourceGainNodeRef = useRef<GainNode | null>(null);
  const sourceAnalyserRef = useRef<AnalyserNode | null>(null);
  const recordingDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const recordingSourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micMeterNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const meterAnimationRef = useRef<number>(0);
  const activeObjectUrlRef = useRef<string | null>(null);
  const downloadUrlRef = useRef<string | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  const [sourceKind, setSourceKind] = useState<SourceKind>('file');
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [embedUrl, setEmbedUrl] = useState('');
  const [embedOriginalUrl, setEmbedOriginalUrl] = useState('');
  const [loadedSource, setLoadedSource] = useState(false);
  const [externalSource, setExternalSource] = useState(false);
  const [sourceCanvasReadable, setSourceCanvasReadable] = useState(true);
  const [sourceError, setSourceError] = useState('');
  const [resolvingSource, setResolvingSource] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [layout, setLayout] = useState<LayoutMode>('pip');
  const [sourceZoom, setSourceZoom] = useState(1);
  const [sourceOffsetX, setSourceOffsetX] = useState(0);
  const [sourceOffsetY, setSourceOffsetY] = useState(0);
  const [embedZoom, setEmbedZoom] = useState(1);
  const [embedOffsetY, setEmbedOffsetY] = useState(0);
  const [cameraZoom, setCameraZoom] = useState(1);
  const [cameraOffsetX, setCameraOffsetX] = useState(0);
  const [cameraOffsetY, setCameraOffsetY] = useState(0);
  const [stackSourceRatio, setStackSourceRatio] = useState(0.5);
  const [isDraggingSource, setIsDraggingSource] = useState(false);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [sourceAudioEnabled, setSourceAudioEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [sourceAudioLevel, setSourceAudioLevel] = useState(0);
  const [micAudioLevel, setMicAudioLevel] = useState(0);
  const [sourceClips, setSourceClips] = useState<SourceClip[]>([]);
  const [activeClipId, setActiveClipId] = useState('');
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [recording, setRecording] = useState(false);
  const [resolution, setResolution] = useState<'1080' | '2160'>('2160');
  const [recordingError, setRecordingError] = useState('');
  const [recordingUrl, setRecordingUrl] = useState('');
  const [recordingName, setRecordingName] = useState('');
  const [recordingFormat, setRecordingFormat] = useState('');

  const ensureSourceAudio = useCallback(async (enabledOverride?: boolean) => {
    const video = sourceVideoRef.current;
    if (!video) return null;
    const AudioContextType = window.AudioContext;
    if (!AudioContextType) return null;
    const context = audioContextRef.current ?? new AudioContextType();
    audioContextRef.current = context;
    await context.resume();

    let sourceNode = sourceAudioNodeRef.current;
    if (!sourceNode) {
      try {
        sourceNode = context.createMediaElementSource(video);
        sourceAudioNodeRef.current = sourceNode;
      } catch {
        return null;
      }
    }

    let gainNode = sourceGainNodeRef.current;
    if (!gainNode) {
      gainNode = context.createGain();
      sourceGainNodeRef.current = gainNode;
      sourceNode.connect(gainNode);
      gainNode.connect(context.destination);

      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      sourceAnalyserRef.current = analyser;
      gainNode.connect(analyser);
    }
    gainNode.gain.setTargetAtTime(
      (enabledOverride ?? sourceAudioEnabled) ? 1 : 0,
      context.currentTime,
      0.01,
    );
    return context;
  }, [sourceAudioEnabled]);

  const toggleSourceAudio = useCallback(async (enabled: boolean) => {
    setSourceAudioEnabled(enabled);

    if (!recording) return;
    if (!enabled) {
      const gainNode = sourceGainNodeRef.current;
      const context = audioContextRef.current;
      if (gainNode && context) {
        gainNode.gain.setTargetAtTime(0, context.currentTime, 0.01);
      }
      const sourceNode = recordingSourceNodeRef.current;
      const destination = recordingDestinationRef.current;
      if (sourceNode && destination) {
        try { sourceNode.disconnect(destination); } catch { /* Already disconnected. */ }
      }
      return;
    }

    await ensureSourceAudio(enabled);
    const sourceNode = sourceAudioNodeRef.current;
    const destination = recordingDestinationRef.current;
    if (!sourceNode || !destination) return;
    try {
      sourceNode.connect(destination);
      recordingSourceNodeRef.current = sourceNode as MediaElementAudioSourceNode;
    } catch {
      // The source is already connected to this recording destination.
    }
  }, [ensureSourceAudio, recording]);

  useEffect(() => {
    if (sourceAudioEnabled) {
      void ensureSourceAudio();
    } else {
      const gainNode = sourceGainNodeRef.current;
      const context = audioContextRef.current;
      if (gainNode && context) gainNode.gain.setTargetAtTime(0, context.currentTime, 0.01);
    }
  }, [ensureSourceAudio, sourceAudioEnabled]);

  useEffect(() => {
    const getLevel = (analyser: AnalyserNode | null) => {
      if (!analyser) return 0;
      const values = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(values);
      let sum = 0;
      let peak = 0;
      for (const value of values) {
        const normalized = (value - 128) / 128;
        peak = Math.max(peak, Math.abs(normalized));
        sum += normalized * normalized;
      }
      const rms = Math.sqrt(sum / values.length);
      return Math.min(1, Math.max(rms * 4.5, peak * 0.7));
    };

    let lastMeterUpdate = 0;
    const updateMeters = () => {
      const now = performance.now();
      if (now - lastMeterUpdate >= 33) {
        setSourceAudioLevel(sourceAudioEnabled ? getLevel(sourceAnalyserRef.current) : 0);
        setMicAudioLevel(micEnabled ? getLevel(micAnalyserRef.current) : 0);
        lastMeterUpdate = now;
      }
      meterAnimationRef.current = requestAnimationFrame(updateMeters);
    };
    updateMeters();
    return () => cancelAnimationFrame(meterAnimationRef.current);
  }, [micEnabled, sourceAudioEnabled]);

  const getDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      const microphones = devices.filter((device) => device.kind === 'audioinput');
      setCameraDevices(cameras);
      setMicDevices(microphones);
      if (!cameraId && cameras.length) setCameraId(cameras[0].deviceId);
      if (!micId && microphones.length) setMicId(microphones[0].deviceId);
    } catch {
      setCameraError('Camera devices could not be listed. Check browser permissions and try again.');
    }
  }, [cameraId, micId]);

  useEffect(() => {
    void getDevices();
    const listener = () => void getDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', listener);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', listener);
  }, [getDevices]);

  useEffect(() => {
    const cameraVideo = cameraVideoRef.current;
    const stream = cameraStreamRef.current;
    if (cameraVideo && stream) {
      if (cameraVideo.srcObject !== stream) cameraVideo.srcObject = stream;
      if (cameraVideo.paused) void cameraVideo.play().catch(() => undefined);
    }
  }, [cameraReady, embedUrl]);

  useEffect(() => {
    const source = sourceVideoRef.current;
    if (!source) return;
    const onTime = () => {
      const nextTime = source.currentTime || 0;
      setCurrentTime(nextTime);
      const activeIndex = sourceClips.findIndex((clip) => clip.id === activeClipId);
      const activeClip = sourceClips[activeIndex];
      const nextClip = sourceClips[activeIndex + 1];

      if (activeClip && nextClip && activeClip.endTime > 0 &&
        activeClip.endTime - nextTime <= 5 &&
        preloadedUrlRef.current !== nextClip.url) {
        preloadedUrlRef.current = nextClip.url;
        const preload = preloadVideoRef.current;
        if (preload) {
          preload.src = nextClip.url;
          preload.load();
        }
      }

      if (activeClip && activeClip.endTime > 0 && nextTime >= activeClip.endTime) {
        if (nextClip) {
          setActiveClipId(nextClip.id);
          setSourceName(nextClip.name);
          setDuration(nextClip.duration);
          setStartTime(nextClip.startTime);
          setEndTime(nextClip.endTime);
          setCurrentTime(nextClip.startTime);
          source.src = nextClip.url;
          source.preload = 'auto';
          source.load();
          source.oncanplay = () => {
            source.currentTime = nextClip.startTime;
            void source.play().catch(() => undefined);
            source.oncanplay = null;
          };
        } else if (recording) {
          const recorder = recorderRef.current;
          if (recorder && recorder.state !== 'inactive') recorder.stop();
          source.pause();
          setRecording(false);
        } else {
          source.pause();
          source.currentTime = activeClip.endTime;
          setCurrentTime(activeClip.endTime);
        }
      }
    };
    const onMeta = () => {
      const length = Number.isFinite(source.duration) ? source.duration : 0;
      setDuration(length);
      setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId
        ? { ...clip, duration: length, startTime: clip.startTime || 0, endTime: clip.endTime || length }
        : clip));
      const activeClip = sourceClips.find((clip) => clip.id === activeClipId);
      setEndTime(activeClip?.endTime && length ? activeClip.endTime : length);
      setStartTime(activeClip?.startTime || 0);
      setCurrentTime(source.currentTime || 0);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onError = () => {
      setSourceError(externalSource
        ? 'This link cannot be played directly here. Try a direct, accessible video file URL or choose a local clip.'
        : 'This video could not be opened. Choose a different video file.');
      setLoadedSource(false);
    };
    source.addEventListener('timeupdate', onTime);
    source.addEventListener('loadedmetadata', onMeta);
    source.addEventListener('play', onPlay);
    source.addEventListener('pause', onPause);
    source.addEventListener('error', onError);
    return () => {
      source.removeEventListener('timeupdate', onTime);
      source.removeEventListener('loadedmetadata', onMeta);
      source.removeEventListener('play', onPlay);
      source.removeEventListener('pause', onPause);
      source.removeEventListener('error', onError);
    };
  }, [activeClipId, externalSource, recording, sourceClips]);

  const drawCover = (ctx: CanvasRenderingContext2D, video: HTMLVideoElement, x: number, y: number, w: number, h: number, zoom = 1, offsetX = 0, offsetY = 0) => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;
    if (zoom < 1) {
      const scale = Math.min(w / vw, h / vh) * zoom;
      const dw = vw * scale;
      const dh = vh * scale;
      const dx = (w - dw) / 2 + ((w - dw) / 2) * offsetX;
      const dy = (h - dh) / 2 + ((h - dh) / 2) * offsetY;
      ctx.drawImage(video, x + dx, y + dy, dw, dh);
      return;
    }
    const scale = Math.max(w / vw, h / vh) * zoom;
    const sw = w / scale;
    const sh = h / scale;
    const maxX = Math.max(0, vw - sw);
    const maxY = Math.max(0, vh - sh);
    const sx = Math.min(maxX, Math.max(0, maxX / 2 + offsetX * maxX / 2));
    const sy = Math.min(maxY, Math.max(0, maxY / 2 + offsetY * maxY / 2));
    ctx.drawImage(video, sx, sy, sw, sh, x, y, w, h);
  };

  const canReadVideoFrame = (video: HTMLVideoElement) => {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const context = probe.getContext('2d');
    if (!context || video.readyState < 2) return false;
    try {
      context.drawImage(video, 0, 0, 1, 1);
      context.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
  };

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = '#182123';
    ctx.fillRect(0, 0, width, height);
    const source = sourceVideoRef.current;
    const camera = cameraVideoRef.current;
    const hasSource = Boolean(source && source.readyState >= 2 && loadedSource && (!externalSource || sourceCanvasReadable));
    const hasCamera = Boolean(camera && camera.readyState >= 2 && cameraReady);

    if (layout === 'stack') {
      const sourceH = Math.round(height * stackSourceRatio);
      if (hasSource) drawCover(ctx, source!, 0, 0, width, sourceH, sourceZoom, sourceOffsetX, sourceOffsetY);
      else {
        ctx.fillStyle = '#2b3738'; ctx.fillRect(0, 0, width, sourceH);
        ctx.fillStyle = '#b9c2bc'; ctx.font = `500 ${Math.round(width * .04)}px Manrope`;
        ctx.textAlign = 'center'; ctx.fillText('CLIP', width / 2, sourceH / 2);
      }
      ctx.fillStyle = '#253332'; ctx.fillRect(0, sourceH, width, height - sourceH);
      if (hasCamera) drawCover(ctx, camera!, 0, sourceH, width, height - sourceH, cameraZoom, cameraOffsetX, cameraOffsetY);
      else {
        ctx.fillStyle = '#344343'; ctx.fillRect(0, sourceH, width, height - sourceH);
        ctx.fillStyle = '#d3d8d0'; ctx.font = `500 ${Math.round(width * .038)}px Manrope`;
        ctx.textAlign = 'center'; ctx.fillText('YOUR CAMERA', width / 2, sourceH + (height - sourceH) / 2);
      }
      const dividerSize = Math.max(4, Math.round(width * .01));
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillRect(0, sourceH - dividerSize / 2, width, dividerSize);
      ctx.fillStyle = 'rgba(38,48,48,.72)';
      ctx.beginPath();
      ctx.roundRect(width * .44, sourceH - dividerSize * 1.5, width * .12, dividerSize * 3, dividerSize * 1.5);
      ctx.fill();
    } else {
      if (hasSource) drawCover(ctx, source!, 0, 0, width, height, sourceZoom, sourceOffsetX, sourceOffsetY);
      else {
        ctx.fillStyle = '#283536'; ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#52625f'; ctx.beginPath(); ctx.arc(width / 2, height * .42, width * .19, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#d0d7d0'; ctx.font = `500 ${Math.round(width * .039)}px Manrope`;
        ctx.textAlign = 'center'; ctx.fillText('YOUR CLIP', width / 2, height * .7);
      }
      const insetW = Math.round(width * .36);
      const insetH = Math.round(insetW * 16 / 9);
      const insetX = width - insetW - Math.round(width * .045);
      const insetY = height - insetH - Math.round(width * .045);
      ctx.save();
      ctx.beginPath();
      const radius = Math.round(width * .025);
      ctx.roundRect(insetX, insetY, insetW, insetH, radius);
      ctx.clip();
      ctx.fillStyle = '#344343'; ctx.fillRect(insetX, insetY, insetW, insetH);
      if (hasCamera) drawCover(ctx, camera!, insetX, insetY, insetW, insetH);
      else {
        ctx.fillStyle = '#d6ded7'; ctx.font = `500 ${Math.round(width * .026)}px Manrope`;
        ctx.textAlign = 'center'; ctx.fillText('CAMERA', insetX + insetW / 2, insetY + insetH / 2);
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,.86)'; ctx.lineWidth = Math.max(2, width * .006);
      ctx.beginPath(); ctx.roundRect(insetX, insetY, insetW, insetH, radius); ctx.stroke();
    }
  }, [cameraOffsetX, cameraOffsetY, cameraReady, cameraZoom, externalSource, layout, loadedSource, sourceCanvasReadable, sourceOffsetX, sourceOffsetY, sourceZoom, stackSourceRatio]);

  useEffect(() => {
    let alive = true;
    let lastPaintAt = 0;
    const loop = (timestamp: number) => {
      if (!alive) return;
      if (timestamp - lastPaintAt >= 1000 / 30) {
        paint();
        lastPaintAt = timestamp;
      }
      animationRef.current = requestAnimationFrame(loop);
    };
    paint();
    animationRef.current = requestAnimationFrame(loop);
    return () => { alive = false; cancelAnimationFrame(animationRef.current); };
  }, [paint]);

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    compositeStreamRef.current?.getTracks().forEach((track) => track.stop());
    capturedSourceStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micMeterNodeRef.current?.disconnect();
    cancelAnimationFrame(meterAnimationRef.current);
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current);
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    audioContextRef.current?.close().catch(() => undefined);
  }, []);

  const setVideoSource = (url: string, name: string, isExternal: boolean) => {
    const video = sourceVideoRef.current;
    if (!video) return;
    setSourceZoom(1);
    setSourceOffsetX(0);
    setSourceOffsetY(0);
    setEmbedUrl('');
    setEmbedOriginalUrl('');
    setSourceError('');
    setRecordingError('');
    setRecordingUrl('');
    setLoadedSource(false);
    setSourceCanvasReadable(!isExternal);
    setDuration(0);
    setSourceName(name);
    setExternalSource(isExternal);
    video.pause();
    video.crossOrigin = isExternal ? 'anonymous' : '';
    video.onloadeddata = () => {
      setSourceCanvasReadable(!isExternal || canReadVideoFrame(video));
      setLoadedSource(true);
    };
    video.src = url;
    video.load();
  };

  const loadClip = (clip: SourceClip, autoplay = false) => {
    setActiveClipId(clip.id);
    setDuration(clip.duration);
    setStartTime(clip.startTime);
    setEndTime(clip.endTime);
    setVideoSource(clip.url, clip.name, false);
    if (autoplay) {
      const video = sourceVideoRef.current;
      if (video) {
        video.onloadeddata = () => {
          video.currentTime = clip.startTime;
          void video.play().catch(() => undefined);
        };
      }
    }
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    const clips = files.map((file, index) => {
      const url = URL.createObjectURL(file);
      objectUrlsRef.current.push(url);
      return {
        id: `clip-${Date.now()}-${index}-${file.name}`,
        name: file.name,
        url,
        duration: 0,
        startTime: 0,
        endTime: 0,
      };
    });
    setSourceClips((current) => [...current, ...clips]);
    if (!activeClipId && clips[0]) loadClip(clips[0]);
    event.target.value = '';
  };

  const socialEmbed = (url: URL) => {
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
      const id = host === 'youtu.be'
        ? url.pathname.split('/').filter(Boolean)[0]
        : url.searchParams.get('v') || url.pathname.match(/\/(?:embed|shorts|live|share)\/([^/?]+)/)?.[1];
      if (id && /^[\w-]{6,}$/.test(id)) {
        return {
          name: 'YouTube preview',
          url: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&mute=1&controls=1&rel=0&playsinline=1&enablejsapi=0`,
        };
      }
    }
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      const id = url.pathname.match(/\/video\/(\d+)/)?.[1];
      if (id) {
        return {
          name: 'TikTok preview',
          url: `https://www.tiktok.com/player/v1/${id}?music_info=1&description=1`,
        };
      }
    }
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
      const match = url.pathname.match(/^\/(p|reel|tv)\/([^/]+)/);
      if (match) {
        return {
          name: 'Instagram preview',
          url: `https://www.instagram.com/${match[1]}/${encodeURIComponent(match[2])}/embed/`,
        };
      }
    }
    if (host === 'x.com' || host === 'twitter.com') {
      const match = url.pathname.match(/^\/[^/]+\/status\/(\d+)/);
      if (match) {
        return {
          name: 'X preview',
          url: `https://platform.twitter.com/embed/Tweet.html?id=${encodeURIComponent(match[1])}&theme=dark`,
        };
      }
    }
    return null;
  };

  const addUrlSource = async () => {
    const value = sourceUrl.trim();
    if (!value) { setSourceError('Paste a video link to preview it.'); return; }
    const values = value.split(',').map((item) => item.trim()).filter(Boolean);
    if (values.length > 1) {
      setResolvingSource(true);
      setSourceError('');
      const resolvedClips: SourceClip[] = [];
      const invalidLinks: string[] = [];

      for (const item of values) {
        let parsed: URL;
        try {
          parsed = new URL(item);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid');
        } catch {
          invalidLinks.push(item);
          continue;
        }

        const host = parsed.hostname.toLowerCase();
        const isShareLink =
          (['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(host) &&
            /^\/share\/[A-Za-z0-9_-]{1,128}\/?$/.test(parsed.pathname)) ||
          ((host === 'vm.tiktok.com' || host === 'vt.tiktok.com')
            ? /^\/[A-Za-z0-9_-]{1,64}\/?$/.test(parsed.pathname)
            : ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'].includes(host) &&
              /^\/t\/[A-Za-z0-9_-]{1,64}\/?$/.test(parsed.pathname)) ||
          (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host) &&
            /^\/share\/[A-Za-z0-9_-]{6,20}\/?$/.test(parsed.pathname)) ||
          (['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(host) &&
            /^\/[^/]+\/status\/\d+/.test(parsed.pathname));

        if (isShareLink) {
          try {
            const resolution = await resolveSocialShare({ url: parsed.href });
            if (resolution.platform === 'x') {
              resolvedClips.push({
                id: `clip-url-${Date.now()}-${resolvedClips.length}`,
                name: 'X video',
                url: resolution.embedUrl,
                duration: 0,
                startTime: 0,
                endTime: 0,
              });
            } else {
              invalidLinks.push(item);
            }
          } catch {
            invalidLinks.push(item);
          }
        } else if (socialEmbed(parsed)) {
          invalidLinks.push(item);
        } else {
          const name = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname);
          resolvedClips.push({
            id: `clip-url-${Date.now()}-${resolvedClips.length}`,
            name,
            url: parsed.href,
            duration: 0,
            startTime: 0,
            endTime: 0,
          });
        }
      }

      setResolvingSource(false);
      if (!resolvedClips.length) {
        setSourceError(invalidLinks.length
          ? 'The comma-separated links could not be loaded. Use direct MP4/video URLs or X status URLs.'
          : 'No valid video links found.');
        return;
      }

      const combined = [...sourceClips, ...resolvedClips];
      setSourceClips(combined);
      loadClip(resolvedClips[0]);
      if (invalidLinks.length) {
        setSourceError(`${invalidLinks.length} link${invalidLinks.length === 1 ? '' : 's'} could not be added. Added ${resolvedClips.length} valid clip${resolvedClips.length === 1 ? '' : 's'}.`);
      }
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(value);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid');
    } catch {
      setSourceError('Enter a valid YouTube, TikTok, Instagram, or direct video URL.');
      return;
    }

    const host = parsed.hostname.toLowerCase();
    const instagramShare = ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(host) &&
      /^\/share\/[A-Za-z0-9_-]{1,128}\/?$/.test(parsed.pathname);
    const tiktokShare = (host === 'vm.tiktok.com' || host === 'vt.tiktok.com')
      ? /^\/[A-Za-z0-9_-]{1,64}\/?$/.test(parsed.pathname)
      : ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'].includes(host) &&
        /^\/t\/[A-Za-z0-9_-]{1,64}\/?$/.test(parsed.pathname);
    const youtubeShare = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host) &&
      /^\/share\/[A-Za-z0-9_-]{6,20}\/?$/.test(parsed.pathname);
    const xStatus = ['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(host) &&
      /^\/[^/]+\/status\/\d+/.test(parsed.pathname);

    if (instagramShare || tiktokShare || youtubeShare || xStatus) {
      setResolvingSource(true);
      setSourceError('');
      try {
        const resolution = await resolveSocialShare({ url: parsed.href });
        clearSource();
        if (resolution.platform === 'x') {
          setSourceName('X video');
          setVideoSource(resolution.embedUrl, 'X video', true);
          setEmbedOriginalUrl(resolution.canonicalUrl);
          return;
        }
        setEmbedUrl(resolution.embedUrl);
        setEmbedZoom(1);
        setEmbedOffsetY(0);
        setEmbedOriginalUrl(resolution.canonicalUrl);
        const platformNames = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };
        setSourceName(`${platformNames[resolution.platform]} preview`);
        setExternalSource(true);
      } catch (error) {
        setSourceError(error instanceof Error
          ? `Social share link could not be resolved: ${error.message}`
          : 'Social share link could not be resolved. Try a direct post or video link.');
      } finally {
        setResolvingSource(false);
      }
      return;
    }

    const embed = socialEmbed(parsed);
    if (embed) {
      clearSource();
      setEmbedUrl(embed.url);
      setEmbedZoom(1);
      setEmbedOffsetY(0);
      setEmbedOriginalUrl(parsed.href);
      setSourceName(embed.name);
      setExternalSource(true);
      setSourceError('');
      return;
    }

    clearSource();
    setVideoSource(parsed.href, parsed.hostname, true);
  };

  const clearSource = () => {
    if (recording) stopRecording();
    sourceVideoRef.current?.pause();
    if (sourceVideoRef.current) sourceVideoRef.current.removeAttribute('src');
    sourceVideoRef.current?.load();
    if (preloadVideoRef.current) {
      preloadVideoRef.current.removeAttribute('src');
      preloadVideoRef.current.load();
    }
    preloadedUrlRef.current = '';
    setEmbedUrl('');
    setEmbedOriginalUrl('');
    setEmbedZoom(1);
    setEmbedOffsetY(0);
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current);
    activeObjectUrlRef.current = null;
    objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrlsRef.current = [];
    setSourceClips([]);
    setActiveClipId('');
    setLoadedSource(false); setSourceCanvasReadable(true); setSourceName(''); setDuration(0); setCurrentTime(0);
    setStartTime(0); setEndTime(0); setExternalSource(false); setSourceError('');
  };

  const attachCameraStream = (stream: MediaStream) => {
    cameraStreamRef.current = stream;
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        if (cameraStreamRef.current !== stream) return;
        cameraStreamRef.current = null;
        setCameraReady(false);
        setCameraError('The camera disconnected. Enable it again to reconnect.');
      }, { once: true });
    });
    const cameraVideo = cameraVideoRef.current;
    if (cameraVideo) {
      cameraVideo.srcObject = stream;
      void cameraVideo.play().catch(() => undefined);
    }
    setCameraReady(true);
  };

  const toggleCamera = async () => {
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is not available in this browser. Use a secure (HTTPS) page.');
      const previousStream = cameraStreamRef.current;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: cameraId ? { deviceId: { exact: cameraId }, width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      attachCameraStream(stream);
      if (previousStream && previousStream !== stream) previousStream.getTracks().forEach((track) => track.stop());
      await getDevices();
    } catch (error) {
      if (!cameraStreamRef.current?.getVideoTracks().some((track) => track.readyState === 'live')) {
        setCameraReady(false);
      }
      const err = error as DOMException;
      setCameraError(err.name === 'NotAllowedError'
        ? 'Camera permission was blocked. Allow camera access in your browser settings, then try again.'
        : err.name === 'NotFoundError'
          ? 'No camera was found. Connect a camera or continue with the preview.'
          : (error instanceof Error ? error.message : 'Camera could not be started.'));
    }
  };

  const stopCamera = () => {
    const stream = cameraStreamRef.current;
    cameraStreamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = null;
    setCameraReady(false);
  };

  const toggleMic = async () => {
    setCameraError('');
    if (micEnabled) {
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
      micMeterNodeRef.current?.disconnect();
      micMeterNodeRef.current = null;
      micAnalyserRef.current = null;
      setMicAudioLevel(0);
      setMicStream(null); setMicEnabled(false); return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not available in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: micId ? { deviceId: { exact: micId } } : true,
        video: false,
      });
      micStreamRef.current = stream;
      setMicStream(stream);
      setMicEnabled(true);
      const AudioContextType = window.AudioContext;
      if (AudioContextType) {
        const context = audioContextRef.current ?? new AudioContextType();
        audioContextRef.current = context;
        await context.resume();
        const meterNode = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;
        meterNode.connect(analyser);
        micMeterNodeRef.current = meterNode;
        micAnalyserRef.current = analyser;
      }
      setMicStream(stream);
      setMicEnabled(true);
      await getDevices();
    } catch (error) {
      const err = error as DOMException;
      setCameraError(err.name === 'NotAllowedError'
        ? 'Microphone permission was blocked. Allow microphone access in browser settings.'
        : error instanceof Error && error.message.includes('not available in this browser')
          ? error.message
        : 'Microphone could not be started. You can still record the clip audio.');
    }
  };

  const seek = (time: number) => {
    const video = sourceVideoRef.current;
    if (!video || !duration) return;
    const safe = Math.min(duration, Math.max(0, time));
    video.currentTime = safe;
    setCurrentTime(safe);
  };

  const togglePlayback = async () => {
    const video = sourceVideoRef.current;
    if (!video || !loadedSource) return;
    if (video.paused) {
      if (video.ended || (duration > 0 && video.currentTime >= duration)) seek(startTime);
      try { await video.play(); } catch { setSourceError('Playback was blocked. Tap play again to start the clip.'); }
    } else video.pause();
  };

  const moveSourceClip = (index: number, offset: number) => {
    if (recording) return;
    setSourceClips((clips) => {
      const nextIndex = index + offset;
      if (nextIndex < 0 || nextIndex >= clips.length) return clips;
      const next = [...clips];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const removeSourceClip = (clipId: string) => {
    if (recording) return;
    const clip = sourceClips.find((item) => item.id === clipId);
    if (clip) {
      URL.revokeObjectURL(clip.url);
      objectUrlsRef.current = objectUrlsRef.current.filter((url) => url !== clip.url);
    }
    const index = sourceClips.findIndex((item) => item.id === clipId);
    const remaining = sourceClips.filter((item) => item.id !== clipId);
    setSourceClips(remaining);
    if (activeClipId === clipId) {
      if (remaining.length) loadClip(remaining[Math.min(index, remaining.length - 1)]);
      else clearSource();
    }
  };

  const timeChanged = (field: 'start' | 'end', value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const next = Math.max(0, Math.min(duration || 99999, parsed));
    if (field === 'start') {
      const start = Math.min(next, endTime > 0 ? endTime - 0.1 : next);
      setStartTime(start);
      setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId ? { ...clip, startTime: start } : clip));
    } else {
      const end = Math.max(startTime + 0.1, next);
      setEndTime(end);
      setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId ? { ...clip, endTime: end } : clip));
    }
  };

  const setStartAtPlayhead = () => {
    const start = Math.min(currentTime, Math.max(0, endTime - 0.1));
    setStartTime(start);
    setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId
      ? { ...clip, startTime: start }
      : clip));
  };

  const setEndAtPlayhead = () => {
    const end = Math.max(startTime + 0.1, currentTime);
    setEndTime(end);
    setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId
      ? { ...clip, endTime: end }
      : clip));
  };

  const previewSelection = () => {
    const video = sourceVideoRef.current;
    if (!video || !loadedSource || recording) return;
    video.pause();
    video.currentTime = startTime;
    setCurrentTime(startTime);
    void video.play().catch(() => undefined);
  };

  const resetSelection = () => {
    if (recording) return;
    const video = sourceVideoRef.current;
    const fullEnd = duration || video?.duration || 0;
    setStartTime(0);
    setEndTime(fullEnd);
    setCurrentTime(0);
    setSourceClips((clips) => clips.map((clip) => clip.id === activeClipId
      ? { ...clip, startTime: 0, endTime: fullEnd }
      : clip));
    if (video) {
      video.pause();
      video.currentTime = 0;
    }
  };

  const startSourceDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (layout !== 'stack' || !loadedSource || (externalSource && !sourceCanvasReadable) || !canvasRef.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const yRatio = (event.clientY - bounds.top) / bounds.height;
    const dividerHitArea = Math.max(0.025, 12 / bounds.height);
    const target = Math.abs(yRatio - stackSourceRatio) <= dividerHitArea
      ? 'split'
      : yRatio < stackSourceRatio ? 'source' : 'camera';
    sourceDragRef.current = {
      pointerId: event.pointerId,
      target,
      startX: event.clientX,
      startY: event.clientY,
      sourceOffsetX,
      sourceOffsetY,
      cameraOffsetX,
      cameraOffsetY,
      splitRatio: stackSourceRatio,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingSource(true);
  };

  const moveSourceDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = sourceDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (drag.target === 'split') {
      const nextRatio = (event.clientY - bounds.top) / bounds.height;
      setStackSourceRatio(Math.max(0.35, Math.min(0.75, nextRatio)));
      return;
    }
    const areaRatio = drag.target === 'source' ? drag.splitRatio : 1 - drag.splitRatio;
    const areaHeight = Math.max(1, bounds.height * areaRatio);
    const deltaX = ((event.clientX - drag.startX) / bounds.width) * 2;
    const deltaY = ((event.clientY - drag.startY) / areaHeight) * 2;
    if (drag.target === 'source') {
      setSourceOffsetX(Math.max(-1, Math.min(1, drag.sourceOffsetX - deltaX)));
      setSourceOffsetY(Math.max(-1, Math.min(1, drag.sourceOffsetY - deltaY)));
    } else {
      setCameraOffsetX(Math.max(-1, Math.min(1, drag.cameraOffsetX - deltaX)));
      setCameraOffsetY(Math.max(-1, Math.min(1, drag.cameraOffsetY - deltaY)));
    }
  };

  const stopSourceDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (sourceDragRef.current?.pointerId !== event.pointerId) return;
    sourceDragRef.current = null;
    setIsDraggingSource(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    sourceVideoRef.current?.pause();
    setRecording(false);
  };

  const startRecording = async () => {
    setRecordingError('');
    setRecordingUrl('');
    if (!loadedSource || embedUrl || !cameraReady) return;
    if (externalSource && !sourceCanvasReadable) {
      setRecordingError('This video host blocks browser recording. Use a CORS-enabled direct video URL or a local clip.');
      return;
    }
    if (!window.MediaRecorder || !canvasRef.current?.captureStream) {
      setRecordingError('Composite recording is not supported in this browser. Try a current version of Chrome, Edge, or Firefox.');
      return;
    }
    if (endTime <= startTime) {
      setRecordingError('Choose an end time after the start time.');
      return;
    }
    const video = sourceVideoRef.current;
    const canvas = canvasRef.current;
    if (!video) return;
    const width = resolution === '2160' ? 2160 : 1080;
    video.currentTime = startTime;

    let mimeType = '';
    const candidates = ['video/mp4;codecs=h264,aac', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
    if (!mimeType) {
      setRecordingError('This browser does not report a supported recording format. Try Chrome, Edge, or Firefox.');
      return;
    }
    canvas.width = width;
    canvas.height = Math.round(width * 16 / 9);
    paint();
    let recordingDestination: MediaStreamAudioDestinationNode | null = null;
    let recordingSourceNode: AudioNode | null = null;
    let recordingMicNode: MediaStreamAudioSourceNode | null = null;
    const cleanRecordingAudio = () => {
      if (recordingSourceNode && recordingDestination) {
        try { recordingSourceNode.disconnect(recordingDestination); } catch { /* Already disconnected. */ }
      }
      recordingMicNode?.disconnect();
      recordingDestination?.stream.getTracks().forEach((track) => track.stop());
      recordingDestinationRef.current = null;
      recordingSourceNodeRef.current = null;
      recordingDestination = null;
      recordingSourceNode = null;
      recordingMicNode = null;
    };
    try {
      const canvasStream = canvas.captureStream(30);
      const mixed = new MediaStream(canvasStream.getVideoTracks());
      compositeStreamRef.current = mixed;
      const AudioContextType = window.AudioContext;
      if (AudioContextType) {
        const audioContext = audioContextRef.current ?? new AudioContextType();
        audioContextRef.current = audioContext;
        const destination = audioContext.createMediaStreamDestination();
        recordingDestination = destination;
        recordingDestinationRef.current = destination;
        if (sourceAudioEnabled) {
          try {
            await ensureSourceAudio();
            let sourceNode = sourceAudioNodeRef.current;
            if (!sourceNode) {
              sourceNode = audioContext.createMediaElementSource(video);
              sourceAudioNodeRef.current = sourceNode;
            }
            sourceNode.connect(destination);
            recordingSourceNode = sourceNode;
            recordingSourceNodeRef.current = sourceNode as MediaElementAudioSourceNode;
          } catch { /* Audio capture can be unavailable even when the video is playable. */ }
        }
        if (micEnabled && micStream?.getAudioTracks().length) {
          recordingMicNode = audioContext.createMediaStreamSource(micStream);
          recordingMicNode.connect(destination);
        }
        destination.stream.getAudioTracks().forEach((track) => mixed.addTrack(track));
        await audioContext.resume();
      } else {
        const videoWithCapture = video as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };
        if (sourceAudioEnabled) {
          const sourceStream = videoWithCapture.captureStream?.() ?? videoWithCapture.mozCaptureStream?.();
          if (sourceStream) {
            capturedSourceStreamRef.current = sourceStream;
            sourceStream.getAudioTracks().forEach((track) => mixed.addTrack(track));
          }
        }
        if (micEnabled && micStream) micStream.getAudioTracks().forEach((track) => mixed.addTrack(track));
      }
      const recorder = new MediaRecorder(mixed, { mimeType, videoBitsPerSecond: resolution === '2160' ? 16_000_000 : 8_000_000 });
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType });
        cleanRecordingAudio();
        compositeStreamRef.current?.getTracks().forEach((track) => track.stop());
        capturedSourceStreamRef.current?.getTracks().forEach((track) => track.stop());
        compositeStreamRef.current = null;
        capturedSourceStreamRef.current = null;
        canvas.width = 540;
        canvas.height = 960;
        paint();
        if (!blob.size) {
          setRecordingError('The browser did not produce a recording. Try a shorter recording or a different browser.');
          return;
        }
        if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
        const url = URL.createObjectURL(blob);
        downloadUrlRef.current = url;
        const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
        setRecordingFormat(extension.toUpperCase());
        setRecordingName(`reaction-${new Date().toISOString().slice(0, 10)}.${extension}`);
        setRecordingUrl(url);
      };
      video.currentTime = startTime;
      await video.play();
      await new Promise<void>((resolve) => {
        if (typeof video.requestVideoFrameCallback === 'function') {
          video.requestVideoFrameCallback(() => resolve());
        } else {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }
      });
      paint();
      recorder.start(250);
      setRecording(true);
    } catch (error) {
      setRecording(false);
      setRecordingError(error instanceof Error ? `Could not start recording: ${error.message}` : 'Could not start recording. Check browser permissions and try again.');
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      cleanRecordingAudio();
      compositeStreamRef.current?.getTracks().forEach((track) => track.stop());
      capturedSourceStreamRef.current?.getTracks().forEach((track) => track.stop());
      compositeStreamRef.current = null;
      capturedSourceStreamRef.current = null;
      canvas.width = 540;
      canvas.height = 960;
      paint();
    }
  };

  const changeCamera = async (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value;
    if (!cameraReady) {
      setCameraId(nextId);
      return;
    }
    const previousStream = cameraStreamRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: nextId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      attachCameraStream(stream);
      setCameraId(nextId);
      setCameraError('');
      if (previousStream && previousStream !== stream) previousStream.getTracks().forEach((track) => track.stop());
    } catch {
      setCameraReady(Boolean(previousStream?.getVideoTracks().some((track) => track.readyState === 'live')));
      setCameraError('That camera could not be selected. The current camera will stay on. Try another device or allow camera access in browser settings.');
    }
  };

  const changeMic = async (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value;
    setMicId(nextId);
    if (!micEnabled) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: nextId } },
        video: false,
      });
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      micStreamRef.current = stream;
      setMicStream(stream);
      setMicEnabled(true);
      micMeterNodeRef.current?.disconnect();
      micAnalyserRef.current = null;

      const AudioContextType = window.AudioContext;
      if (AudioContextType) {
        const context = audioContextRef.current ?? new AudioContextType();
        audioContextRef.current = context;
        await context.resume();
        const meterNode = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;
        meterNode.connect(analyser);
        micMeterNodeRef.current = meterNode;
        micAnalyserRef.current = analyser;
      }
      setMicStream(stream);
      setCameraError('');
      await getDevices();
    } catch {
      setCameraError('That microphone could not be selected. The current microphone will stay on.');
    }
  };

  const timelinePercent = duration ? (currentTime / duration) * 100 : 0;
  const startPercent = duration ? (startTime / duration) * 100 : 0;
  const endPercent = duration ? (endTime / duration) * 100 : 0;
  const totalMarkedDuration = sourceClips.reduce((total, clip) => total + Math.max(0, (clip.endTime || clip.duration) - (clip.startTime || 0)), 0);
  const externalVideoFallback = externalSource && loadedSource && !sourceCanvasReadable && !embedUrl;
  const showCameraElement = Boolean(embedUrl || externalVideoFallback);
  const recordDisabled = !loadedSource || Boolean(embedUrl) || !cameraReady || recording || !duration;

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><Clapperboard size={16} strokeWidth={2.5} /></span><span>reaction studio</span></div>
        <div className="top-kicker">A little room for your real-time take</div>
        <div className="local-pill"><i /> Local clips and recordings stay here</div>
      </header>

      <main className="app-wrap">
        <div className="page-heading">
          <div>
            <div className="micro-label">YOUR RECORDING DESK / 01</div>
            <h1>Make the moment yours.</h1>
            <p>Set up your clip, find your frame, and record the part worth sharing.</p>
          </div>
          <div className="top-kicker">NO UPLOADS · NO ACCOUNTS</div>
        </div>

        <div className="workspace">
          <section className="main-column" aria-label="Recording preview and timeline">
            <div className="panel preview-card">
              <div className="section-head">
                <div className="section-title"><Smartphone size={15} /> Portrait preview</div>
                <span className="micro-label">9:16 SOCIAL FRAME</span>
              </div>
              <div className="preview-stage">
                <div className="portrait-frame">
                  <video
                    ref={sourceVideoRef}
                    playsInline
                    preload="auto"
                    muted={false}
                    style={externalVideoFallback
                      ? { display: 'block', position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 1 }
                      : { display: 'none' }}
                    data-testid="video-source"
                  />
                  <video ref={preloadVideoRef} preload="auto" muted style={{ display: 'none' }} aria-hidden="true" />
                  <canvas
                    ref={canvasRef}
                    width={540}
                    height={960}
                    style={{
                      display: embedUrl || externalVideoFallback ? 'none' : 'block',
                      cursor: layout === 'stack' && loadedSource && (!externalSource || sourceCanvasReadable) ? (isDraggingSource ? 'grabbing' : 'grab') : 'default',
                      touchAction: layout === 'stack' && loadedSource && (!externalSource || sourceCanvasReadable) ? 'none' : 'auto',
                    }}
                    onPointerDown={startSourceDrag}
                    onPointerMove={moveSourceDrag}
                    onPointerUp={stopSourceDrag}
                    onPointerCancel={stopSourceDrag}
                    aria-label="Live portrait composite preview"
                    data-testid="preview-canvas"
                  />
                  {embedUrl && <div
                    data-testid="panel-embed-window"
                    style={{
                      position: 'absolute',
                      zIndex: 1,
                      left: 0,
                      top: 0,
                      width: '100%',
                      height: layout === 'stack' ? `${stackSourceRatio * 100}%` : '100%',
                      overflow: 'hidden',
                      background: '#182123',
                    }}
                  >
                    <iframe
                      src={embedUrl}
                      title={sourceName}
                      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      style={{
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        width: '100%',
                        height: layout === 'stack' ? `${100 / stackSourceRatio}%` : '100%',
                        border: 0,
                        background: '#182123',
                        transform: layout === 'stack'
                          ? `translate(-50%, calc(-50% - ${((sourceZoom - stackSourceRatio) * 50 * embedOffsetY).toFixed(2)}%)) scale(${sourceZoom})`
                          : `translate(-50%, -50%) scale(${sourceZoom})`,
                        transformOrigin: 'center center',
                      }}
                      data-testid="iframe-social-preview"
                    />
                  </div>}
                  <div
                    data-testid="camera-preview-window"
                    style={showCameraElement && cameraReady
                      ? layout === 'pip'
                        ? { position: 'absolute', zIndex: 2, right: '4%', bottom: '4%', width: '36%', height: '25%', overflow: 'hidden', border: '2px solid rgba(255,255,255,.9)', borderRadius: 10, background: '#263332' }
                        : { position: 'absolute', zIndex: 2, left: 0, bottom: 0, width: '100%', height: `${(1 - stackSourceRatio) * 100}%`, overflow: 'hidden', borderTop: '2px solid rgba(255,255,255,.9)', background: '#263332' }
                      : { display: 'none' }}
                  >
                    <video
                      ref={cameraVideoRef}
                      autoPlay
                      playsInline
                      muted
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        transform: layout === 'stack'
                          ? `scaleX(-1) scale(${cameraZoom}) translate(${cameraOffsetX * 20}%, ${cameraOffsetY * 20}%)`
                          : 'scaleX(-1)',
                        transformOrigin: 'center center',
                        background: '#263332',
                      }}
                      data-testid="video-camera"
                    />
                  </div>
                  {!loadedSource && !embedUrl && <div className="preview-empty">
                    <div className="empty-mark"><Film size={20} /></div>
                    <strong>Your portrait frame</strong>
                    <span>Add a local clip to see the full reaction layout here.</span>
                  </div>}
              {embedUrl && <a href={embedOriginalUrl} target="_blank" rel="noreferrer" className="camera-chip" style={{ zIndex: 4, color: 'inherit', textDecoration: 'none' }} data-testid="link-open-social-source">{sourceName} · Open original ↗</a>}
                  {!embedUrl && <div className="camera-chip"><Camera size={11} /> {cameraReady ? 'CAMERA LIVE' : 'CAMERA OFF'}</div>}
                </div>
              </div>
              <div className="preview-meta">
                <div className="mode-group" aria-label="Preview layout">
                  <button type="button" className={`mode-btn ${layout === 'pip' ? 'active' : ''}`} onClick={() => setLayout('pip')} data-testid="button-layout-pip">
                    <span className="layout-symbol pip-symbol" /> Picture in picture
                  </button>
                  <button type="button" className={`mode-btn ${layout === 'stack' ? 'active' : ''}`} onClick={() => setLayout('stack')} data-testid="button-layout-stack">
                    <span className="layout-symbol stack-symbol" /> Stacked
                  </button>
                </div>
                <div className="resolution">{resolution} × {resolution === '2160' ? '3840' : '1920'} px</div>
              </div>
              <div className="framing-tools" data-testid="panel-framing">
                <div className="framing-copy">
                  <strong>{embedUrl ? 'Linked video framing' : 'Source framing'}</strong>
                  <span>{!loadedSource && !embedUrl ? 'Load a source to enable framing.' : layout === 'stack' ? 'Arrange both panels and resize the split.' : 'Crop and position the source and camera.'}</span>
                </div>
                <div className="framing-controls-grid framing-controls-grid-linked">
                  {layout === 'stack' && <label className="zoom-control split-control" htmlFor="framing-stack-split">
                    <span>Clip panel</span>
                    <input id="framing-stack-split" type="range" min="35" max="75" step="1" value={Math.round(stackSourceRatio * 100)} onChange={(event) => setStackSourceRatio(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-stack-split" />
                    <output>{Math.round(stackSourceRatio * 100)}%</output>
                  </label>}
                  <label className="zoom-control" htmlFor="framing-source-zoom">
                    <span>Video zoom</span>
                    <input id="framing-source-zoom" type="range" min="0.5" max="2.5" step="0.05" value={sourceZoom} onChange={(event) => { const zoom = Number(event.target.value); setSourceZoom(zoom); setEmbedZoom(zoom); }} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-source-zoom" />
                    <output>{sourceZoom.toFixed(1)}×</output>
                  </label>
                  {embedUrl
                    ? <label className="zoom-control" htmlFor="framing-video-position">
                        <span>Video position</span>
                        <input id="framing-video-position" type="range" min="-100" max="100" step="1" value={Math.round(embedOffsetY * 100)} onChange={(event) => setEmbedOffsetY(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-video-position" />
                        <output>{embedOffsetY === 0 ? 'Center' : `${embedOffsetY > 0 ? 'Up' : 'Down'} ${Math.abs(Math.round(embedOffsetY * 100))}%`}</output>
                      </label>
                    : <>
                        <label className="zoom-control" htmlFor="framing-video-horizontal">
                          <span>Video horizontal</span>
                          <input id="framing-video-horizontal" type="range" min="-100" max="100" step="1" value={Math.round(sourceOffsetX * 100)} onChange={(event) => setSourceOffsetX(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-video-horizontal" />
                          <output>{Math.round(sourceOffsetX * 100)}%</output>
                        </label>
                        <label className="zoom-control" htmlFor="framing-video-vertical">
                          <span>Video vertical</span>
                          <input id="framing-video-vertical" type="range" min="-100" max="100" step="1" value={Math.round(sourceOffsetY * 100)} onChange={(event) => setSourceOffsetY(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-video-vertical" />
                          <output>{Math.round(sourceOffsetY * 100)}%</output>
                        </label>
                      </>}
                  <label className="zoom-control" htmlFor="framing-camera-horizontal">
                    <span>Camera horizontal</span>
                    <input id="framing-camera-horizontal" type="range" min="-100" max="100" step="1" value={Math.round(cameraOffsetX * 100)} onChange={(event) => setCameraOffsetX(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-camera-horizontal" />
                    <output>{Math.round(cameraOffsetX * 100)}%</output>
                  </label>
                  <label className="zoom-control" htmlFor="framing-camera-vertical">
                    <span>Camera vertical</span>
                    <input id="framing-camera-vertical" type="range" min="-100" max="100" step="1" value={Math.round(cameraOffsetY * 100)} onChange={(event) => setCameraOffsetY(Number(event.target.value) / 100)} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-camera-vertical" />
                    <output>{Math.round(cameraOffsetY * 100)}%</output>
                  </label>
                  <label className="zoom-control" htmlFor="framing-camera-zoom">
                    <span>Camera zoom</span>
                    <input id="framing-camera-zoom" type="range" min="1" max="2.5" step="0.05" value={cameraZoom} onChange={(event) => setCameraZoom(Number(event.target.value))} disabled={recording || (!loadedSource && !embedUrl)} data-testid="input-framing-camera-zoom" />
                    <output>{cameraZoom.toFixed(1)}×</output>
                  </label>
                </div>
                <button type="button" className="framing-reset" onClick={() => {
                  setStackSourceRatio(0.5);
                  setSourceZoom(1); setEmbedZoom(1);
                  setSourceOffsetX(0); setSourceOffsetY(0); setEmbedOffsetY(0);
                  setCameraZoom(1); setCameraOffsetX(0); setCameraOffsetY(0);
                }} disabled={recording || (!loadedSource && !embedUrl)} data-testid="button-reset-framing">Reset</button>
              </div>
            </div>

            <div className="panel transport">
              <div className="transport-top">
                <div className="section-title"><Scissors size={15} /> Segment timeline</div>
                <div className="time-readout">{fmt(currentTime)} <span style={{ color: '#a1a39b' }}>/ {fmt(duration)}</span></div>
              </div>
              <div className="timeline" aria-label="Clip timeline">
                <div className="timeline-track">
                  <div className="timeline-range" style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }} />
                  <div className="playhead" style={{ left: `${timelinePercent}%` }} />
                  <input
                    aria-label="Seek clip timeline"
                    type="range" min="0" max={duration || 1} step="0.1" value={Math.min(currentTime, duration || 0)} disabled={recording}
                    onChange={(event) => seek(Number(event.target.value))}
                    data-testid="input-timeline-seek"
                  />
                </div>
                <div className="tick-row"><span>00:00</span><span>{fmt(duration / 4)}</span><span>{fmt(duration / 2)}</span><span>{fmt(duration * .75)}</span><span>{fmt(duration)}</span></div>
              </div>
              <div className="transport-controls">
                <div className="transport-left">
                  <button type="button" className="control-button" aria-label="Return to start" onClick={() => seek(startTime)} data-testid="button-seek-start"><RotateCcw size={14} /></button>
                  <button type="button" className="control-button play-button" aria-label={playing ? 'Pause clip' : 'Play clip'} onClick={() => void togglePlayback()} disabled={!loadedSource} data-testid="button-play-toggle">
                    {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                  </button>
                  <span className="range-label">MARKED {fmt(sourceClips.length > 1 ? totalMarkedDuration : Math.max(0, endTime - startTime))}</span>
                </div>
                <div className={`recording-status ${recording ? 'on' : ''}`}><span className="record-dot" />{recording ? 'RECORDING' : loadedSource ? 'READY WHEN YOU ARE' : 'ADD A CLIP TO BEGIN'}</div>
              </div>
            </div>
            <div className="privacy-strip"><LockKeyhole size={13} /> Your clip, camera, and recording never leave this browser.</div>
          </section>

          <aside className="side-column" aria-label="Recording setup">
            <div className="panel setup-panel">
              <div className="section-head">
                <div className="section-title"><Settings2 size={15} /> Quick setup</div>
                <span className="micro-label">01 — 03</span>
              </div>
              <div className="source-tabs">
                <button type="button" className={`source-tab ${sourceKind === 'file' ? 'active' : ''}`} onClick={() => setSourceKind('file')} data-testid="tab-source-file"><FileVideo size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />Local clip</button>
                  <button type="button" className={`source-tab ${sourceKind === 'url' ? 'active' : ''}`} onClick={() => setSourceKind('url')} data-testid="tab-source-url"><Link2 size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />Video link</button>
              </div>

              {sourceKind === 'file' ? <>
                <input ref={fileInputRef} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" multiple onChange={onFile} hidden data-testid="input-video-file" />
                <button type="button" className="upload-area" onClick={() => fileInputRef.current?.click()} data-testid="button-choose-video">
                  <Plus size={17} />
                  <strong>{loadedSource ? 'Add more clips' : 'Choose clips from your device'}</strong>
                  <span>MP4, MOV, WebM · select multiple · processed locally</span>
                </button>
              </> : <>
                <label className="field-label" htmlFor="video-url">Paste a video link</label>
                <div className="input-row">
                  <input id="video-url" className="text-input" type="text" placeholder="MP4 URL, or comma-separated video URLs" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} data-testid="input-video-url" />
                  <button type="button" className="control-button" onClick={() => void addUrlSource()} disabled={resolvingSource} aria-label={resolvingSource ? 'Resolving video URL' : 'Load video URL'} data-testid="button-load-url"><Play size={13} /></button>
                </div>
                {resolvingSource && <span role="status" className="top-kicker">Resolving social share link…</span>}
              </>}

              {(loadedSource || embedUrl) && <div className="source-loaded"><Film size={13} /><span title={sourceName}>{sourceName || 'Video source ready'}</span><button type="button" onClick={clearSource} aria-label="Remove video source" data-testid="button-clear-source"><X size={13} /></button></div>}
              {sourceClips.length > 0 && <div className="source-timeline" data-testid="source-timeline">
                <div className="source-timeline-head">
                  <span>Source timeline</span>
                  <strong>{sourceClips.length} {sourceClips.length === 1 ? 'clip' : 'clips'}</strong>
                </div>
                {sourceClips.map((clip, index) => (
                  <div className={`source-timeline-item ${activeClipId === clip.id ? 'active' : ''}`} key={clip.id} data-testid={`source-clip-${index}`}>
                    <button type="button" className="source-clip-main" onClick={() => loadClip(clip)} disabled={recording} title={clip.name}>
                      <span className="source-clip-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="source-clip-name">{clip.name}</span>
                      <span className="source-clip-duration">{fmt(Math.max(0, (clip.endTime || clip.duration) - (clip.startTime || 0)))}</span>
                    </button>
                    <button type="button" className="source-clip-action" onClick={() => moveSourceClip(index, -1)} disabled={recording || index === 0} aria-label={`Move ${clip.name} earlier`}>↑</button>
                    <button type="button" className="source-clip-action" onClick={() => moveSourceClip(index, 1)} disabled={recording || index === sourceClips.length - 1} aria-label={`Move ${clip.name} later`}>↓</button>
                    <button type="button" className="source-clip-action" onClick={() => removeSourceClip(clip.id)} disabled={recording} aria-label={`Remove ${clip.name}`}>×</button>
                  </div>
                ))}
              </div>}
              {sourceError && <div className="error-box" role="alert">{sourceError}</div>}

              <div className="divider" />
              <div className="setting-line">
                <div><div className="setting-name">Camera</div><span className="setting-sub">{cameraReady ? 'Preview is live' : 'Permission requested only when enabled'}</span></div>
                <input className="toggle" type="checkbox" checked={cameraReady} onChange={() => cameraReady ? stopCamera() : void toggleCamera()} aria-label="Enable camera" data-testid="toggle-camera" />
              </div>
              <label className="field-label" htmlFor="camera-choice">Camera device</label>
              <select id="camera-choice" className="select-input" value={cameraId} onChange={changeCamera} disabled={!cameraDevices.length} data-testid="select-camera">
                {cameraDevices.length ? cameraDevices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>) : <option value="">No camera detected yet</option>}
              </select>
              <div className="setting-line" style={{ marginTop: 13 }}>
                <div><div className="setting-name">Source video audio</div><span className="setting-sub">Include the original clip sound</span></div>
                <input className="toggle" type="checkbox" checked={sourceAudioEnabled} onChange={(event) => void toggleSourceAudio(event.target.checked)} aria-label="Enable source video audio" data-testid="toggle-source-audio" />
              </div>
              <div className="audio-meter-row" aria-label="Source audio level" data-testid="meter-source">
                <span>Source</span>
                <div className="audio-meter"><i style={{ width: `${Math.round(sourceAudioLevel * 100)}%` }} /></div>
                <strong>{sourceAudioEnabled ? `${Math.round(sourceAudioLevel * 100)}%` : 'OFF'}</strong>
              </div>
              <div className="setting-line" style={{ marginTop: 13 }}>
                <div><div className="setting-name">Microphone audio</div><span className="setting-sub">Mix your voice with the clip</span></div>
                <input className="toggle" type="checkbox" checked={micEnabled} onChange={() => void toggleMic()} aria-label="Enable microphone audio" data-testid="toggle-microphone" />
              </div>
              {micDevices.length > 0 && <>
                <label className="field-label" htmlFor="microphone-choice" style={{ marginTop: 10 }}>Microphone device</label>
                <select id="microphone-choice" className="select-input" value={micId} onChange={(event) => void changeMic(event)} disabled={recording} data-testid="select-microphone">
                  {micDevices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
                </select>
              </>}
              <div className="audio-meter-row" aria-label="Microphone audio level" data-testid="meter-microphone">
                <span>Mic</span>
                <div className="audio-meter"><i style={{ width: `${Math.round(micAudioLevel * 100)}%` }} /></div>
                <strong>{micEnabled ? `${Math.round(micAudioLevel * 100)}%` : 'OFF'}</strong>
              </div>
              {cameraError && <div className="error-box" role="alert">{cameraError}</div>}

              <div className="divider" />
              <div className="section-title" style={{ marginBottom: 12 }}><Scissors size={14} /> Choose your moment</div>
              <div className="time-fields">
                <div className="time-field">
                  <label htmlFor="start-time">START</label>
                  <div className="time-row"><input id="start-time" className="time-input" type="number" min="0" max={duration || undefined} step="0.1" value={toTimeInput(startTime)} onChange={(event) => timeChanged('start', event.target.value)} disabled={recording} data-testid="input-start-time" /><button type="button" className="set-button" onClick={setStartAtPlayhead} disabled={!loadedSource || recording} data-testid="button-set-start">Set here</button></div>
                </div>
                <div className="time-field">
                  <label htmlFor="end-time">END</label>
                  <div className="time-row"><input id="end-time" className="time-input" type="number" min="0" max={duration || undefined} step="0.1" value={toTimeInput(endTime)} onChange={(event) => timeChanged('end', event.target.value)} disabled={recording} data-testid="input-end-time" /><button type="button" className="set-button" onClick={setEndAtPlayhead} disabled={!loadedSource || recording} data-testid="button-set-end">Set here</button></div>
                </div>
              </div>
              <div className="time-actions" style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" className="set-button" onClick={previewSelection} disabled={!loadedSource || recording} data-testid="button-preview-selection">Preview selection</button>
                <button type="button" className="set-button" onClick={resetSelection} disabled={!loadedSource || recording} data-testid="button-reset-selection">Reset trim</button>
              </div>
              <div className="helper-note"><CircleHelp size={12} />Move the playhead, choose START and END, then preview this clip’s exact range. The selected range applies to playback and recording.</div>

              <div className="divider" />
              <div className="setting-line">
                <div><div className="setting-name">Export size</div><span className="setting-sub">Portrait, 9:16</span></div>
                <select className="select-input select-small" value={resolution} onChange={(event) => setResolution(event.target.value as '1080' | '2160')} data-testid="select-resolution">
                  <option value="1080">1080 × 1920</option>
                  <option value="2160">2160 × 3840</option>
                </select>
              </div>
              <div className="helper-note"><Info size={12} />Higher resolution can use more memory and may be limited by your device. Format is selected from browser support; MP4 is preferred when available.</div>

              <div className="record-wrap">
                <button type="button" className={`record-cta ${recording ? 'stop' : ''}`} disabled={!recording && recordDisabled} onClick={() => recording ? stopRecording() : void startRecording()} data-testid="button-record">
                  {recording ? <><Square size={14} fill="currentColor" /> Stop recording</> : <><span className="record-dot" /> Start recording</>}
                </button>
                {!cameraReady && !externalSource && <p className="record-hint">Enable your camera to make a composite recording.</p>}
                {!window.MediaRecorder && <p className="record-hint">This browser does not support composite recording.</p>}
              </div>
              {recordingError && <div className="error-box" role="alert">{recordingError}</div>}
              {recordingUrl && <div className="success-box" role="status">
                Your reaction is ready · {recordingFormat}
                <br /><a className="download-link" href={recordingUrl} download={recordingName} data-testid="link-download-recording"><Download size={13} /> Download {recordingName}</a>
              </div>}
            </div>
            <p className="footer-note">Resolution, video detail, and file container depend on your browser and device. Keep this tab open while recording.</p>
          </aside>
        </div>
      </main>

    </div>
  );
}

export default App;
