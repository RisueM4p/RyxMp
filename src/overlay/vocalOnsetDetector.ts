/**
 * Dual-band real-time Windows system loopback audio analyzer built on Web Audio API:
 *
 * 1. Vocal Onset Band (300 Hz – 3,400 Hz): Detects vocal syllable transients for
 *    line-only `.lrc` vocal alignment.
 * 2. Sub-Bass Kick Band (20 Hz – 140 Hz): Drives the subtle global `--beat-energy` (0..1)
 *    scale breathing (+0%..+8%) and 3D Cursor-Light glow thump on every kick drum hit.
 *
 * Captures silent Windows WASAPI desktop loopback audio (zero OS popup, zero echo).
 */

export interface VocalOnsetSample {
  active: boolean;
  onsetDetected: boolean;
  vocalEnergy: number; // normalized 0..1
  bassEnergy: number; // normalized 0..1 sub-bass kick pulse (20Hz–140Hz)
}

export class VocalOnsetDetector {
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private vocalAnalyser: AnalyserNode | null = null;
  private bassAnalyser: AnalyserNode | null = null;
  private vocalTimeBuf: Float32Array<ArrayBuffer> | null = null;
  private bassTimeBuf: Float32Array<ArrayBuffer> | null = null;

  private isStarting = false;
  private isActive = false;

  // Vocal transient tracking
  private noiseFloor = 0.014;
  private prevVocalRms = 0;
  private lastOnsetPerfMs = 0;

  // Sub-bass kick tracking (20Hz–140Hz)
  private bassNoiseFloor = 0.025;
  private bassPeak = 0.14;
  private smoothedBassEnergy = 0;

  async start(): Promise<boolean> {
    if (this.isActive) return true;
    if (this.isStarting) return false;
    if (!navigator.mediaDevices?.getDisplayMedia) return false;

    this.isStarting = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        },
        video: true
      });

      // Immediately stop dummy video track so GPU video capture costs 0%
      stream.getVideoTracks().forEach((track) => {
        track.stop();
        stream.removeTrack(track);
      });

      if (stream.getAudioTracks().length === 0) {
        this.stop();
        return false;
      }

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);

      // Branch 1: Human vocal frequency band (300 Hz – 3,400 Hz)
      const vocalHighpass = ctx.createBiquadFilter();
      vocalHighpass.type = 'highpass';
      vocalHighpass.frequency.value = 300;
      vocalHighpass.Q.value = 0.707;

      const vocalLowpass = ctx.createBiquadFilter();
      vocalLowpass.type = 'lowpass';
      vocalLowpass.frequency.value = 3400;
      vocalLowpass.Q.value = 0.707;

      const vocalAnalyser = ctx.createAnalyser();
      vocalAnalyser.fftSize = 1024;
      vocalAnalyser.smoothingTimeConstant = 0.25;

      source.connect(vocalHighpass);
      vocalHighpass.connect(vocalLowpass);
      vocalLowpass.connect(vocalAnalyser);

      // Branch 2: Sub-bass kick drum band (20 Hz – 140 Hz)
      const bassHighpass = ctx.createBiquadFilter();
      bassHighpass.type = 'highpass';
      bassHighpass.frequency.value = 20;
      bassHighpass.Q.value = 0.707;

      const bassLowpass = ctx.createBiquadFilter();
      bassLowpass.type = 'lowpass';
      bassLowpass.frequency.value = 140;
      bassLowpass.Q.value = 0.8;

      const bassAnalyser = ctx.createAnalyser();
      bassAnalyser.fftSize = 1024;
      bassAnalyser.smoothingTimeConstant = 0.2;

      source.connect(bassHighpass);
      bassHighpass.connect(bassLowpass);
      bassLowpass.connect(bassAnalyser);

      // Never connect to ctx.destination -> guaranteed zero echo
      this.mediaStream = stream;
      this.audioContext = ctx;
      this.vocalAnalyser = vocalAnalyser;
      this.bassAnalyser = bassAnalyser;
      this.vocalTimeBuf = new Float32Array(vocalAnalyser.fftSize);
      this.bassTimeBuf = new Float32Array(bassAnalyser.fftSize);
      this.isActive = true;
      this.noiseFloor = 0.014;
      this.prevVocalRms = 0;
      this.bassNoiseFloor = 0.025;
      this.bassPeak = 0.14;
      this.smoothedBassEnergy = 0;

      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        this.stop();
      });

      return true;
    } catch {
      this.stop();
      return false;
    } finally {
      this.isStarting = false;
    }
  }

  stop(): void {
    this.isActive = false;
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      this.mediaStream = null;
    }
    if (this.audioContext) {
      void this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.vocalAnalyser = null;
    this.bassAnalyser = null;
    this.vocalTimeBuf = null;
    this.bassTimeBuf = null;
    this.smoothedBassEnergy = 0;
  }

  getActive(): boolean {
    return this.isActive;
  }

  sample(
    nowPerf: number,
    sensitivity = 0.55,
    minSyllableGapOverrideMs?: number
  ): VocalOnsetSample {
    if (
      !this.isActive ||
      !this.vocalAnalyser ||
      !this.bassAnalyser ||
      !this.vocalTimeBuf ||
      !this.bassTimeBuf
    ) {
      return { active: false, onsetDetected: false, vocalEnergy: 0, bassEnergy: 0 };
    }

    // 1. Sample 300–3400Hz vocal band RMS
    this.vocalAnalyser.getFloatTimeDomainData(this.vocalTimeBuf);
    let vocalSumSq = 0;
    const vLen = this.vocalTimeBuf.length;
    for (let i = 0; i < vLen; i++) {
      const s = this.vocalTimeBuf[i];
      vocalSumSq += s * s;
    }
    const vocalRms = Math.sqrt(vocalSumSq / vLen);

    const sens = Math.max(0.1, Math.min(1.0, sensitivity));
    const floorAlpha = vocalRms < this.noiseFloor ? 0.12 : 0.028;
    this.noiseFloor = Math.max(
      0.005,
      this.noiseFloor * (1 - floorAlpha) + vocalRms * floorAlpha
    );

    const flux = vocalRms - this.prevVocalRms;
    this.prevVocalRms = this.prevVocalRms * 0.45 + vocalRms * 0.55;

    const ratioThreshold = 1.98 - sens * 0.78;
    const fluxThreshold = 0.003 + (1 - sens) * 0.011;
    const minAbsRms = 0.01 + (1 - sens) * 0.016;
    const minSyllableGapMs = minSyllableGapOverrideMs ?? Math.round(165 - sens * 70);

    const ratio = vocalRms / Math.max(this.noiseFloor, 0.006);
    const gapElapsed = nowPerf - this.lastOnsetPerfMs >= minSyllableGapMs;

    const onsetDetected =
      gapElapsed &&
      vocalRms >= minAbsRms &&
      ratio >= ratioThreshold &&
      flux >= fluxThreshold;

    if (onsetDetected) {
      this.lastOnsetPerfMs = nowPerf;
    }

    // 2. Sample 20–140Hz sub-bass kick band RMS
    this.bassAnalyser.getFloatTimeDomainData(this.bassTimeBuf);
    let bassSumSq = 0;
    const bLen = this.bassTimeBuf.length;
    for (let i = 0; i < bLen; i++) {
      const s = this.bassTimeBuf[i];
      bassSumSq += s * s;
    }
    const bassRms = Math.sqrt(bassSumSq / bLen);

    // Track adaptive bass baseline and peak so both punchy EDM and chill tracks breathe cleanly
    const bassFloorAlpha = bassRms < this.bassNoiseFloor ? 0.1 : 0.02;
    this.bassNoiseFloor = Math.max(
      0.01,
      this.bassNoiseFloor * (1 - bassFloorAlpha) + bassRms * bassFloorAlpha
    );
    this.bassPeak = Math.max(bassRms, this.bassPeak * 0.994, 0.09);

    const excessBass = Math.max(0, bassRms - this.bassNoiseFloor * 0.72);
    const span = Math.max(0.04, this.bassPeak - this.bassNoiseFloor * 0.55);
    const rawBassPulse = Math.max(0, Math.min(1, Math.pow(excessBass / span, 1.35)));

    // Snappy attack (kick hit), smooth musical decay
    this.smoothedBassEnergy =
      rawBassPulse > this.smoothedBassEnergy
        ? this.smoothedBassEnergy * 0.3 + rawBassPulse * 0.7
        : this.smoothedBassEnergy * 0.84 + rawBassPulse * 0.16;

    const normalizedVocal = Math.max(0, Math.min(1, vocalRms / 0.18));
    return {
      active: true,
      onsetDetected,
      vocalEnergy: normalizedVocal,
      bassEnergy: Math.max(0, Math.min(1, this.smoothedBassEnergy))
    };
  }
}
