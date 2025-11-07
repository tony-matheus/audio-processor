import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import MediaInfoFactory from 'mediainfo.js';

/**
 * Minimal, single‑file "Squoosh‑for‑Audio" starter
 * - Probe with MediaInfo (WASM)
 * - Quick waveform + preview (WebAudio)
 * - Transcode via FFmpeg.wasm -> MP3/Opus/FLAC (if codecs available)
 *
 * Notes:
 * - All work happens client‑side. No uploads.
 * - FFmpeg.wasm loads ~20–30MB on first use (cached afterwards).
 * - Some @ffmpeg/ffmpeg builds don’t ship every codec; we feature‑detect.
 */
export default function App() {
  const [file, setFile] = useState(null);
  const [mediaInfo, setMediaInfo] = useState(null);
  const [probeError, setProbeError] = useState('');
  const [ffmpegReady, setFfmpegReady] = useState(false);
  const [ffmpegLogs, setFfmpegLogs] = useState([]);
  const [encoding, setEncoding] = useState(false);
  const [encodedUrl, setEncodedUrl] = useState('');
  const [encodedName, setEncodedName] = useState('');
  const [format, setFormat] = useState('mp3'); // mp3 | opus | flac
  const [bitrate, setBitrate] = useState(192); // kbps for lossy
  const [duration, setDuration] = useState(0);
  const [supports, setSupports] = useState({
    mp3: true,
    opus: true,
    flac: true,
  });

  const audioRef = useRef(null);
  const canvasRef = useRef(null);
  const ctxRef = useRef(null);
  const audioBufferRef = useRef(null);

  // Lazily create FFmpeg instance once
  const ffmpeg = useMemo(() => new FFmpeg(), []);

  useEffect(() => {
    // Load FFmpeg on mount
    (async () => {
      try {
        ffmpeg.on('log', ({ message }) =>
          setFfmpegLogs((l) => [...l, message])
        );
        await ffmpeg.load();
        setFfmpegReady(true);
        // Simple codec smoke tests (best‑effort):
        try {
          const result = await ffmpeg.exec(['-hide_banner', '-codecs']);
          const text = Array.isArray(result) ? result.join('\n') : '';
          setSupports({
            mp3:
              /libmp3lame/.test(text) ||
              /\sE\.\.\.\.\.\.A libmp3lame/.test(text),
            opus: /libopus/.test(text),
            flac: /flac\s/.test(text),
          });
        } catch (_) {
          // If listing codecs fails, keep defaults; we'll handle errors on encode.
        }
      } catch (err) {
        setFfmpegLogs((l) => [...l, `FFmpeg load error: ${String(err)}`]);
      }
    })();
  }, [ffmpeg]);

  // Handle file selection -> probe via MediaInfo + prepare preview
  useEffect(() => {
    if (!file) return;
    setMediaInfo(null);
    setProbeError('');
    setEncodedUrl('');
    setEncodedName('');
    setFfmpegLogs([]);

    // 1) Probe with MediaInfo (WASM)
    (async () => {
      try {
        const MediaInfo = await MediaInfoFactory({ format: 'object' });
        console.log('MediaInfo', MediaInfo);
        console.log('file', file);
        const result = await MediaInfo.analyzeData(
          () => file.size,
          async (chunkSize, offset) => {
            const slice = file.slice(offset, offset + chunkSize);
            const buf = await slice.arrayBuffer();
            return new Uint8Array(buf);
          }
        );
        setMediaInfo(result);
      } catch (err) {
        console.error('Probe error:', err);
        setProbeError(String(err));
      }
    })();

    // 2) Decode small slice for preview/waveform using WebAudio
    (async () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioCtx();
        const head = await file
          .slice(0, Math.min(3_000_000, file.size))
          .arrayBuffer();
        const audioBuffer = await audioCtx.decodeAudioData(head);
        setDuration(audioBuffer.duration);
        drawWaveform(audioBuffer);
      } catch (err) {
        console.warn('Preview decode failed:', err);
      }
    })();
  }, [file]);

  function drawWaveform(audioBuffer) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = (canvas.width = canvas.offsetWidth);
    const height = (canvas.height = 120);
    const ctx = (ctxRef.current ||= canvas.getContext('2d'));
    ctx.clearRect(0, 0, width, height);

    const channel = audioBuffer.getChannelData(0);
    const step = Math.ceil(channel.length / width);
    const amp = height / 2;

    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < width; i++) {
      let min = 1.0;
      let max = -1.0;
      for (let j = 0; j < step; j++) {
        const datum = channel[i * step + j] || 0;
        if (datum < min) min = datum;
        if (datum > max) max = datum;
      }
      ctx.moveTo(i, (1 + min) * amp);
      ctx.lineTo(i, (1 + max) * amp);
    }
    ctx.stroke();
  }

  async function handleEncode() {
    if (!file) return;
    setEncoding(true);
    setEncodedUrl('');
    setEncodedName('');

    try {
      const inputName = `input_${file.name}`;
      const data = new Uint8Array(await file.arrayBuffer());
      await ffmpeg.writeFile(inputName, data);

      const base = file.name.replace(/\.[^.]+$/, '');
      let out = '';
      let args = ['-hide_banner', '-y', '-i', inputName];

      if (format === 'mp3') {
        out = `${base}.mp3`;
        args.push('-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, out);
      } else if (format === 'opus') {
        out = `${base}.opus`;
        args.push('-c:a', 'libopus', '-b:a', `${bitrate}k`, out);
      } else if (format === 'flac') {
        out = `${base}.flac`;
        args.push('-c:a', 'flac', out);
      } else {
        throw new Error('Unsupported format');
      }

      await ffmpeg.exec(args);

      const outData = await ffmpeg.readFile(out);
      const blob = new Blob([outData], { type: mimeFor(out) });
      const url = URL.createObjectURL(blob);
      setEncodedUrl(url);
      setEncodedName(out);
    } catch (err) {
      setFfmpegLogs((l) => [...l, `Encode error: ${String(err)}`]);
      alert(
        'Encoding failed. Check the log panel for details. The selected codec may be missing in this FFmpeg build.'
      );
    } finally {
      setEncoding(false);
    }
  }

  function mimeFor(name) {
    if (name.endsWith('.mp3')) return 'audio/mpeg';
    if (name.endsWith('.opus')) return 'audio/opus';
    if (name.endsWith('.flac')) return 'audio/flac';
    return 'application/octet-stream';
  }

  function pickFile(e) {
    const f = e.target.files?.[0];
    if (f) setFile(f);
  }

  function renderProbe() {
    if (probeError) {
      return (
        <div className='rounded-xl border p-3 text-sm'>
          <div className='font-semibold'>Probe error</div>
          <pre className='whitespace-pre-wrap break-words'>{probeError}</pre>
        </div>
      );
    }
    if (!mediaInfo) return null;
    const gen = mediaInfo?.general?.[0] || {};
    const audio = mediaInfo?.audio?.[0] || {};

    const flags = [];
    if (gen?.IsTruncated === 'Yes') flags.push('File appears truncated');
    if (gen?.ErrorDetectionType)
      flags.push(`ErrorDetection: ${gen.ErrorDetectionType}`);

    return (
      <div className='grid gap-2 rounded-xl border p-3 text-sm'>
        <div className='font-semibold'>Probe (MediaInfo)</div>
        <div>
          <span className='font-medium'>Format:</span> {gen.Format || '—'}
        </div>
        <div>
          <span className='font-medium'>Duration:</span>{' '}
          {fmtSeconds(Number(gen.Duration) / 1000 || duration)}
        </div>
        <div>
          <span className='font-medium'>Bit rate:</span>{' '}
          {gen.OverallBitRate
            ? `${Math.round(Number(gen.OverallBitRate) / 1000)} kbps`
            : '—'}
        </div>
        <div>
          <span className='font-medium'>Audio Codec:</span>{' '}
          {audio.Format || '—'}
        </div>
        <div>
          <span className='font-medium'>Channels:</span> {audio.Channels || '—'}
        </div>
        <div>
          <span className='font-medium'>Sample Rate:</span>{' '}
          {audio.SamplingRate ? `${audio.SamplingRate} Hz` : '—'}
        </div>
        {flags.length ? (
          <div className='rounded-lg bg-yellow-100 p-2 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-100'>
            Possible issues: {flags.join('; ')}
          </div>
        ) : null}
      </div>
    );
  }

  function fmtSeconds(sec = 0) {
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    return [h, m, s]
      .map((v, i) => (i === 0 ? String(v) : String(v).padStart(2, '0')))
      .filter((v, i) => v !== '0' || i > 0)
      .join(':');
  }

  return (
    <div className='mx-auto max-w-3xl space-y-4 p-4'>
      <header className='space-y-2'>
        <h1 className='text-2xl font-bold'>Squoosh‑for‑Audio · Starter</h1>
        <p className='text-sm opacity-80'>
          Choose an audio file, inspect it locally with{' '}
          <code>MediaInfo (WASM)</code>, preview a slice, then compress it via{' '}
          <code>FFmpeg.wasm</code> to MP3 / Opus / FLAC.
        </p>
      </header>

      <section className='rounded-2xl border p-4'>
        <div className='flex flex-wrap items-center gap-3'>
          <input
            type='file'
            accept='audio/*'
            onChange={pickFile}
            className='block'
          />
          {file && (
            <span className='text-sm opacity-70'>
              {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB
            </span>
          )}
        </div>
      </section>

      {file && (
        <>
          <section className='grid gap-4 rounded-2xl border p-4'>
            <div className='grid gap-2'>
              <div className='font-semibold'>Preview</div>
              <canvas
                ref={canvasRef}
                className='h-[120px] w-full rounded-lg border'
              />
              <audio
                ref={audioRef}
                controls
                className='w-full'
                src={URL.createObjectURL(file)}
              />
            </div>
            {renderProbe()}
          </section>

          <section className='grid gap-3 rounded-2xl border p-4'>
            <div className='font-semibold'>Encode</div>
            <div className='flex flex-wrap items-center gap-3'>
              <label className='flex items-center gap-2 text-sm'>
                <span className='opacity-70'>Format</span>
                <select
                  className='rounded-lg border px-2 py-1'
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                >
                  <option value='mp3'>
                    MP3 {supports.mp3 ? '' : '(codec missing)'}
                  </option>
                  <option value='opus'>
                    Opus {supports.opus ? '' : '(codec missing)'}
                  </option>
                  <option value='flac'>
                    FLAC {supports.flac ? '' : '(codec missing)'}
                  </option>
                </select>
              </label>

              {format !== 'flac' && (
                <label className='flex items-center gap-2 text-sm'>
                  <span className='opacity-70'>Bitrate: {bitrate} kbps</span>
                  <input
                    type='range'
                    min={64}
                    max={320}
                    step={16}
                    value={bitrate}
                    onChange={(e) => setBitrate(Number(e.target.value))}
                  />
                </label>
              )}

              <button
                disabled={!ffmpegReady || encoding}
                onClick={handleEncode}
                className='rounded-2xl border px-4 py-2 text-sm font-medium shadow-sm disabled:opacity-50'
              >
                {encoding
                  ? 'Encoding…'
                  : ffmpegReady
                  ? 'Encode'
                  : 'Loading FFmpeg…'}
              </button>

              {encodedUrl && (
                <a
                  href={encodedUrl}
                  download={encodedName}
                  className='rounded-2xl border px-3 py-2 text-sm shadow-sm'
                >
                  Download {encodedName}
                </a>
              )}
            </div>

            <details className='rounded-lg border p-2 text-xs'>
              <summary className='cursor-pointer font-semibold'>Log</summary>
              <pre className='mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words'>
                {ffmpegLogs.join('\n') || 'No logs yet.'}
              </pre>
            </details>
          </section>
        </>
      )}

      <footer className='text-xs opacity-60'>
        Built with React + Tailwind, FFmpeg.wasm and MediaInfo.js. All
        processing runs locally in your browser.
      </footer>
    </div>
  );
}
