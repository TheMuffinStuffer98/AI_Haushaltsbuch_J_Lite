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

function draw(image, maxSide, maxScale) {
  const scale = Math.min(maxScale, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

// Graustufen und mehr Kontrast: blasser Thermodruck wird so deutlich besser erkannt.
function prepare(image) {
  const { canvas, context } = draw(image, 1800, 2);
  const data = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = data.data;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const gray = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    pixels[i] = gray;
    sum += gray;
  }
  const mean = sum / (pixels.length / 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const value = Math.max(0, Math.min(255, (pixels[i] - mean) * 1.6 + 170));
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
  }
  context.putImageData(data, 0, 0);
  return canvas;
}

export async function recognize(file, onProgress = () => {}) {
  report = onProgress;
  const canvas = prepare(await loadImage(file));
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas);
  return data.text;
}

export async function shrinkPhoto(file) {
  const { canvas } = draw(await loadImage(file), 1000, 1);
  return canvas.toDataURL('image/jpeg', 0.72);
}

// Lädt die Erkennungsdateien einmal, damit der Service Worker sie für offline behält.
export async function prepareOffline() {
  for (const name of OFFLINE_FILES) {
    const response = await fetch(BASE + name);
    if (!response.ok) throw new Error('Bonerkennung konnte nicht geladen werden.');
    await response.arrayBuffer();
  }
}
