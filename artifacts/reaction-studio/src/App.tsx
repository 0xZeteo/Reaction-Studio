import { useCallback, useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Camera, CircleHelp, Clapperboard, Download, Film,
  FileVideo, Info, Link2, LockKeyhole, Pause, Play, Plus, RotateCcw,
  Scissors, Settings2, Smartphone, Square, X,
} from 'lucide-react';

type SourceKind = 'file' | 'url';
type LayoutMode = 'pip' | 'stack';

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
  const activeObjectUrlRef = useRef<string | null>(null);
  const downloadUrlRef = useRef<string | null>(null);

  const [sourceKind, setSourceKind] = useState<SourceKind>('file');
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [embedUrl, setEmbedUrl] = useState('');
  const [embedOriginalUrl, setEmbedOriginalUrl] = useState('');
  const [loadedSource, setLoadedSource] = useState(false);
  const [externalSource, setExternalSource] = useState(false);
  const [sourceCanvasReadable, setSourceCanvasReadable] = useState(true);
  const [sourceError, setSourceError] = useState('');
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
  const [stackSourceRatio, setStackSourceRatio] = useState(0.62);
  const [isDraggingSource, setIsDraggingSource] = useState(false);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [micEnabled, setMicEnabled] = useState(false);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [recording, setRecording] = useState(false);
  const [resolution, setResolution] = useState<'1080' | '2160'>('2160');
  const [recordingError, setRecordingError] = useState('');
  const [recordingUrl, setRecordingUrl] = useState('');
  const [recordingName, setRecordingName] = useState('');
  const [recordingFormat, setRecordingFormat] = useState('');

  const getDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      setCameraDevices(cameras);
      if (!cameraId && cameras.length) setCameraId(cameras[0].deviceId);
    } catch {
      setCameraError('Camera devices could not be listed. Check browser permissions and try again.');
    }
  }, [cameraId]);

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
    const onTime = () => setCurrentTime(source.currentTime || 0);
    const onMeta = () => {
      const length = Number.isFinite(source.duration) ? source.duration : 0;
      setDuration(length);
      setEndTime(length);
      setStartTime(0);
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
  }, [externalSource]);

  const drawCover = (ctx: CanvasRenderingContext2D, video: HTMLVideoElement, x: number, y: number, w: number, h: number, zoom = 1, offsetX = 0, offsetY = 0) => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;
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
      if (hasSource) drawCover(ctx, source!, 0, 0, width, height);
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
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current);
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    audioContextRef.current?.close().catch(() => undefined);
  }, []);

  const setVideoSource = (url: string, name: string, isExternal: boolean) => {
    const video = sourceVideoRef.current;
    if (!video) return;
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

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current);
    const url = URL.createObjectURL(file);
    activeObjectUrlRef.current = url;
    setVideoSource(url, file.name, false);
    event.target.value = '';
  };

  const socialEmbed = (url: URL) => {
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      const id = host === 'youtu.be'
        ? url.pathname.split('/').filter(Boolean)[0]
        : url.searchParams.get('v') || url.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1];
      if (id && /^[\w-]{6,}$/.test(id)) {
        return {
          name: 'YouTube preview',
          url: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?controls=1&rel=0`,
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
    return null;
  };

  const addUrlSource = () => {
    const value = sourceUrl.trim();
    if (!value) { setSourceError('Paste a video link to preview it.'); return; }
    try {
      const parsed = new URL(value);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid');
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
    } catch {
      setSourceError('Enter a valid YouTube, TikTok, Instagram, or direct video URL.');
    }
  };

  const clearSource = () => {
    if (recording) stopRecording();
    sourceVideoRef.current?.pause();
    if (sourceVideoRef.current) sourceVideoRef.current.removeAttribute('src');
    sourceVideoRef.current?.load();
    setEmbedUrl('');
    setEmbedOriginalUrl('');
    setEmbedZoom(1);
    setEmbedOffsetY(0);
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current);
    activeObjectUrlRef.current = null;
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
      setMicStream(null); setMicEnabled(false); return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not available in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStreamRef.current = stream;
      setMicStream(stream); setMicEnabled(true);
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

  const timeChanged = (field: 'start' | 'end', value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const next = Math.max(0, Math.min(duration || 99999, parsed));
    if (field === 'start') {
      const start = Math.min(next, endTime > 0 ? endTime - 0.1 : next);
      setStartTime(start);
    } else {
      setEndTime(Math.max(startTime + 0.1, next));
    }
  };

  const setStartAtPlayhead = () => setStartTime(Math.min(currentTime, Math.max(0, endTime - 0.1)));
  const setEndAtPlayhead = () => setEndTime(Math.max(startTime + 0.1, currentTime));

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
        try {
          let sourceNode = sourceAudioNodeRef.current;
          if (!sourceNode) {
            sourceNode = audioContext.createMediaElementSource(video);
            sourceAudioNodeRef.current = sourceNode;
            sourceNode.connect(audioContext.destination);
          }
          sourceNode.connect(destination);
          recordingSourceNode = sourceNode;
        } catch { /* Audio capture can be unavailable even when the video is playable. */ }
        if (micEnabled && micStream?.getAudioTracks().length) {
          recordingMicNode = audioContext.createMediaStreamSource(micStream);
          recordingMicNode.connect(destination);
        }
        destination.stream.getAudioTracks().forEach((track) => mixed.addTrack(track));
        await audioContext.resume();
      } else {
        const videoWithCapture = video as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };
        const sourceStream = videoWithCapture.captureStream?.() ?? videoWithCapture.mozCaptureStream?.();
        if (sourceStream) {
          capturedSourceStreamRef.current = sourceStream;
          sourceStream.getAudioTracks().forEach((track) => mixed.addTrack(track));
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

  const timelinePercent = duration ? (currentTime / duration) * 100 : 0;
  const startPercent = duration ? (startTime / duration) * 100 : 0;
  const endPercent = duration ? (endTime / duration) * 100 : 0;
  const externalVideoFallback = externalSource && loadedSource && !sourceCanvasReadable && !embedUrl;
  const showCameraElement = Boolean(embedUrl || externalVideoFallback);
  const recordDisabled = !loadedSource || Boolean(embedUrl) || !cameraReady || recording || !duration;

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><Clapperboard size={16} strokeWidth={2.5} /></span><span>reaction studio</span></div>
        <div className="top-kicker">A little room for your real-time take</div>
        <div className="local-pill"><i /> Everything stays on this device</div>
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
                    preload="metadata"
                    muted={false}
                    style={externalVideoFallback
                      ? { display: 'block', position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 1 }
                      : { display: 'none' }}
                    data-testid="video-source"
                  />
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
                        height: layout === 'stack' ? `${100 / stackSourceRatio * 100}%` : '100%',
                        border: 0,
                        background: '#182123',
                        transform: layout === 'stack'
                          ? `translate(-50%, calc(-50% - ${((embedZoom / stackSourceRatio - 1) * 50 * embedOffsetY).toFixed(2)}%)) scale(${embedZoom})`
                          : `translate(-50%, -50%) scale(${embedZoom})`,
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
              {layout === 'stack' && loadedSource && (!externalSource || sourceCanvasReadable) && <div className="framing-tools" data-testid="panel-video-framing">
                <div className="framing-copy"><strong>Stacked framing</strong><span>Drag either panel to move it; drag the divider to resize.</span></div>
                <label className="zoom-control split-control" htmlFor="stack-split">
                  <span>Clip panel</span>
                  <input id="stack-split" type="range" min="35" max="75" step="1" value={Math.round(stackSourceRatio * 100)} onChange={(event) => setStackSourceRatio(Number(event.target.value) / 100)} data-testid="input-stack-split" />
                  <output>{Math.round(stackSourceRatio * 100)}%</output>
                </label>
                <label className="zoom-control" htmlFor="clip-zoom">
                  <span>Clip zoom</span>
                  <input id="clip-zoom" type="range" min="1" max="2.5" step="0.05" value={sourceZoom} onChange={(event) => setSourceZoom(Number(event.target.value))} data-testid="input-clip-zoom" />
                  <output>{sourceZoom.toFixed(1)}×</output>
                </label>
                <label className="zoom-control" htmlFor="camera-zoom">
                  <span>Camera zoom</span>
                  <input id="camera-zoom" type="range" min="1" max="2.5" step="0.05" value={cameraZoom} onChange={(event) => setCameraZoom(Number(event.target.value))} data-testid="input-camera-zoom" />
                  <output>{cameraZoom.toFixed(1)}×</output>
                </label>
                <button type="button" className="framing-reset" onClick={() => {
                  setStackSourceRatio(0.62);
                  setSourceZoom(1); setSourceOffsetX(0); setSourceOffsetY(0);
                  setCameraZoom(1); setCameraOffsetX(0); setCameraOffsetY(0);
                }} data-testid="button-reset-framing">Reset</button>
              </div>}
              {layout === 'stack' && embedUrl && <div className="framing-tools" data-testid="panel-embed-framing">
                <div className="framing-copy"><strong>Linked video framing</strong><span>Adjust the player crop; its overlays move with it.</span></div>
                <label className="zoom-control split-control" htmlFor="embed-stack-split">
                  <span>Clip panel</span>
                  <input id="embed-stack-split" type="range" min="35" max="75" step="1" value={Math.round(stackSourceRatio * 100)} onChange={(event) => setStackSourceRatio(Number(event.target.value) / 100)} data-testid="input-embed-stack-split" />
                  <output>{Math.round(stackSourceRatio * 100)}%</output>
                </label>
                <label className="zoom-control" htmlFor="embed-vertical-position">
                  <span>Video position</span>
                  <input id="embed-vertical-position" type="range" min="-100" max="100" step="1" value={Math.round(embedOffsetY * 100)} onChange={(event) => setEmbedOffsetY(Number(event.target.value) / 100)} data-testid="input-embed-vertical-position" />
                  <output>{embedOffsetY === 0 ? 'Center' : `${embedOffsetY > 0 ? 'Up' : 'Down'} ${Math.abs(Math.round(embedOffsetY * 100))}%`}</output>
                </label>
                <label className="zoom-control" htmlFor="embed-zoom">
                  <span>Video zoom</span>
                  <input id="embed-zoom" type="range" min="1" max="2.5" step="0.05" value={embedZoom} onChange={(event) => setEmbedZoom(Number(event.target.value))} data-testid="input-embed-zoom" />
                  <output>{embedZoom.toFixed(1)}×</output>
                </label>
                <label className="zoom-control" htmlFor="embed-camera-horizontal">
                  <span>Camera horizontal</span>
                  <input id="embed-camera-horizontal" type="range" min="-100" max="100" step="1" value={Math.round(cameraOffsetX * 100)} onChange={(event) => setCameraOffsetX(Number(event.target.value) / 100)} data-testid="input-embed-camera-horizontal" />
                  <output>{Math.round(cameraOffsetX * 100)}%</output>
                </label>
                <label className="zoom-control" htmlFor="embed-camera-vertical">
                  <span>Camera vertical</span>
                  <input id="embed-camera-vertical" type="range" min="-100" max="100" step="1" value={Math.round(cameraOffsetY * 100)} onChange={(event) => setCameraOffsetY(Number(event.target.value) / 100)} data-testid="input-embed-camera-vertical" />
                  <output>{Math.round(cameraOffsetY * 100)}%</output>
                </label>
                <label className="zoom-control" htmlFor="embed-camera-zoom">
                  <span>Camera zoom</span>
                  <input id="embed-camera-zoom" type="range" min="1" max="2.5" step="0.05" value={cameraZoom} onChange={(event) => setCameraZoom(Number(event.target.value))} data-testid="input-embed-camera-zoom" />
                  <output>{cameraZoom.toFixed(1)}×</output>
                </label>
                <button type="button" className="framing-reset" onClick={() => {
                  setStackSourceRatio(0.62);
                  setEmbedZoom(1); setEmbedOffsetY(0);
                  setCameraZoom(1); setCameraOffsetX(0); setCameraOffsetY(0);
                }} data-testid="button-reset-embed-framing">Reset</button>
              </div>}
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
                  <span className="range-label">MARKED {fmt(Math.max(0, endTime - startTime))}</span>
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
                <input ref={fileInputRef} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" onChange={onFile} hidden data-testid="input-video-file" />
                <button type="button" className="upload-area" onClick={() => fileInputRef.current?.click()} data-testid="button-choose-video">
                  <Plus size={17} />
                  <strong>{loadedSource ? 'Choose a different clip' : 'Choose a clip from your device'}</strong>
                  <span>MP4, MOV, WebM · processed locally</span>
                </button>
              </> : <>
                <label className="field-label" htmlFor="video-url">Paste a video link</label>
                <div className="input-row">
                  <input id="video-url" className="text-input" type="url" placeholder="YouTube, TikTok, Instagram, or MP4 URL" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} data-testid="input-video-url" />
                  <button type="button" className="control-button" onClick={addUrlSource} aria-label="Load video URL" data-testid="button-load-url"><Play size={13} /></button>
                </div>
              </>}

              {(loadedSource || embedUrl) && <div className="source-loaded"><Film size={13} /><span title={sourceName}>{sourceName || 'Video source ready'}</span><button type="button" onClick={clearSource} aria-label="Remove video source" data-testid="button-clear-source"><X size={13} /></button></div>}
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
                <div><div className="setting-name">Microphone audio</div><span className="setting-sub">Mix your voice with the clip</span></div>
                <input className="toggle" type="checkbox" checked={micEnabled} onChange={() => void toggleMic()} aria-label="Enable microphone audio" data-testid="toggle-microphone" />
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
              <div className="helper-note"><CircleHelp size={12} />Start sets where the clip begins. The end marker does not stop playback or recording. Press Stop recording when you’re done.</div>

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
