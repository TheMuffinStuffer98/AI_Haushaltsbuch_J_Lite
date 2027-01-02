// Bonerkennung mit Tesseract, vollständig aus lokalen Dateien. Kein Bild verlässt das Gerät.
const BASE = new URL('../vendor/tesseract/', import.meta.url).href;
const OFFLINE_FILES = ['tesseract.esm.min.js', 'worker.min.js', 'tesseract-core-simd-lstm.wasm.js', 'deu.traineddata.gz'];

let workerPromise = null;
let report = () => {};

function onLog(message) {
  if (message.status === 'recognizing text') report(`Lese Bon … ${Math.round((message.progress || 0) * 100)} %`);
  else report('Bereite Bonerkennung vor …');
}

function getWorker() {
  if (!workerPromise) {
    workerPromise = import('../vendor/tesseract/tesseract.esm.min.js')
      .then(({ default: Tesseract }) => Tesseract.createWorker('deu', 1, {
        workerPath: `${BASE}worker.min.js`,
        corePath: BASE.replace(/\/$/, ''),
        langPath: BASE.replace(/\/$/, ''),
        workerBlobURL: false,
        cacheMethod: 'none', // der Service Worker hält die Datei bereits vor
        logger: onLog,
      }))
      .catch((error) => {
        workerPromise = null; // nächster Versuch soll neu laden dürfen
        throw error;
      });
  }
  return workerPromise;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Das Bild konnte nicht gelesen werden.')); };
    image.src = url;
  });
}

/** Die schmale Seite bestimmt, wie groß die Schrift auf einem langen Bon bleibt. */
function draw(image, { short, long, maxScale }) {
  const [w, h] = [image.naturalWidth, image.naturalHeight];
  const scale = Math.min(maxScale, short / Math.min(w, h), long / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

// Graustufen, jeder Punkt im Verhältnis zur Helligkeit seiner Umgebung: gleicht Schatten und
// blassen Thermodruck aus.
function prepare(image, short) {
  const { canvas, context } = draw(image, { short, long: 3600, maxScale: 2 });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height);
  const pixels = data.data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];

  // Summentabelle: Mittelwert jedes Ausschnitts mit vier Zugriffen
  const stride = width + 1;
  const table = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let line = 0;
    for (let x = 0; x < width; x++) {
      line += gray[y * width + x];
      table[(y + 1) * stride + x + 1] = table[y * stride + x + 1] + line;
    }
  }
  const r = Math.max(12, Math.round(Math.min(width, height) / 24));
  for (let y = 0; y < height; y++) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(height, y + r + 1)];
    for (let x = 0; x < width; x++) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(width, x + r + 1)];
      const sum = table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const i = y * width + x;
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = Math.max(0, Math.min(255, 235 + (gray[i] / Math.max(1, mean) - 1) * 420));
    }
  }
  context.putImageData(data, 0, 0);
  return canvas;
}

/** Liest den Bon in mehreren Größen, bis accept(text) zufrieden ist. Lesefehler fallen je Größe anders aus. */
export async function recognize(file, onProgress, accept) {
  report = onProgress;
  const image = await loadImage(file);
  const worker = await getWorker();
  for (const short of [1200, 900, 1800]) {
    const { data } = await worker.recognize(prepare(image, short));
    if (accept(data.text)) return;
  }
}

export async function shrinkPhoto(file) {
  const { canvas } = draw(await loadImage(file), { short: 1800, long: 3200, maxScale: 1 });
  return canvas.toDataURL('image/jpeg', 0.75);
}

// Lädt die Erkennungsdateien einmal, damit der Service Worker sie für offline behält.
export async function prepareOffline() {
  for (const name of OFFLINE_FILES) {
    const response = await fetch(BASE + name);
    if (!response.ok) throw new Error('Bonerkennung konnte nicht geladen werden.');
    await response.arrayBuffer();
  }
}
