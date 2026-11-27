/**
 * Generates a genuine, playable WebM video Blob simulating overhead shop footage
 * of arecanut (paakku) harvest buckets passing through a counting corridor.
 * This allows immediate local testing of the real computer vision pipeline.
 */
export async function generateSampleBucketVideo(bucketCount: number): Promise<{
  blobUrl: string;
  filename: string;
}> {
  const width = 640;
  const height = 360;
  const fps = 30;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to create offscreen canvas for sample video generation.');
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder for generating sample footage.');
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 1_800_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  interface SimBucket {
    spawnFrame: number;
    laneY: number;
    speed: number;
    radius: number;
    rimColor: string;
    seed: number;
  }

  const buckets: SimBucket[] = [];
  const lanePositions = [110, 250];
  const framesBetweenBuckets = 22;
  const warmupFrames = 18;

  for (let i = 0; i < bucketCount; i++) {
    const laneIdx = i % 2;
    buckets.push({
      spawnFrame: warmupFrames + i * framesBetweenBuckets,
      laneY: lanePositions[laneIdx] + ((i % 3) - 1) * 10,
      speed: 5.4,
      radius: 30 + (i % 2) * 3,
      rimColor: i % 3 === 0 ? '#15803D' : i % 3 === 1 ? '#1E3A2F' : '#166534',
      seed: i * 17 + 5,
    });
  }

  const lastSpawn = buckets.length > 0 ? buckets[buckets.length - 1].spawnFrame : warmupFrames;
  const totalFrames = lastSpawn + Math.ceil((width + 120) / 5.4) + 12;

  return new Promise((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Failed while encoding sample shop video.'));
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      resolve({
        blobUrl,
        filename: `shop_batch_${bucketCount}_buckets_${stamp}.webm`,
      });
    };

    recorder.start();

    let frame = 0;
    const renderStep = () => {
      // Static textured shop floor background so adaptive background model stabilizes cleanly
      ctx.fillStyle = '#181D19';
      ctx.fillRect(0, 0, width, height);

      // Subtle floor guide rails
      ctx.fillStyle = '#202822';
      ctx.fillRect(0, 56, width, 108);
      ctx.fillRect(0, 196, width, 108);

      ctx.strokeStyle = '#2D3A30';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 56);
      ctx.lineTo(width, 56);
      ctx.moveTo(0, 164);
      ctx.lineTo(width, 164);
      ctx.moveTo(0, 196);
      ctx.lineTo(width, 196);
      ctx.moveTo(0, 304);
      ctx.lineTo(width, 304);
      ctx.stroke();

      // Floor markings
      ctx.fillStyle = '#2A362D';
      for (let gx = 40; gx < width; gx += 80) {
        ctx.fillRect(gx, 177, 28, 6);
      }

      // Draw active buckets
      for (const b of buckets) {
        const age = frame - b.spawnFrame;
        if (age < 0) continue;
        const x = -b.radius - 12 + age * b.speed;
        if (x > width + b.radius + 16) continue;
        const y = b.laneY;

        // Soft drop shadow
        ctx.beginPath();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
        ctx.arc(x + 4, y + 6, b.radius + 3, 0, Math.PI * 2);
        ctx.fill();

        // Outer bucket rim
        ctx.beginPath();
        ctx.fillStyle = b.rimColor;
        ctx.arc(x, y, b.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#4ADE80';
        ctx.stroke();

        // Inner bucket shadow cavity
        ctx.beginPath();
        ctx.fillStyle = '#0D1911';
        ctx.arc(x, y, b.radius - 5, 0, Math.PI * 2);
        ctx.fill();

        // 10 distinct arecanuts (paakku kannu) visible inside each bucket
        for (let n = 0; n < 10; n++) {
          const angle = (n / 10) * Math.PI * 2 + b.seed * 0.2;
          const dist = n < 3 ? 6 : b.radius * 0.52;
          const nx = x + Math.cos(angle) * dist;
          const ny = y + Math.sin(angle) * dist;
          ctx.beginPath();
          ctx.fillStyle = n % 2 === 0 ? '#65A30D' : '#CA8A04';
          ctx.ellipse(nx, ny, 5.5, 4, angle, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      frame += 1;
      if (frame <= totalFrames) {
        setTimeout(renderStep, 1000 / fps);
      } else {
        recorder.stop();
        stream.getTracks().forEach((t) => t.stop());
      }
    };

    renderStep();
  });
}
