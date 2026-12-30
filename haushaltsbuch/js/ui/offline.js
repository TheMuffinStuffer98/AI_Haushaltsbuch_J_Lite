// Bonerkennung einmal je Gerät laden, damit der Service Worker sie für offline behält.
const FLAG = 'haushaltsbuch.ocrReady';

export function ocrReady() {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}

/** true, wenn die Dateien jetzt dauerhaft bereitliegen. */
export async function loadOcr() {
  const ocr = await import('../ocr.js');
  await ocr.prepareOffline();
  // Ohne aktiven Service Worker wurde nichts zwischengespeichert: beim nächsten Start erneut versuchen.
  if (!navigator.serviceWorker?.controller) return false;
  try {
    localStorage.setItem(FLAG, '1');
  } catch {
    // Ohne Merker wird beim nächsten Start einfach noch einmal geladen.
  }
  return true;
}

export function scheduleOcr(delay = 5000) {
  if (ocrReady() || !navigator.serviceWorker) return;
  setTimeout(async () => {
    try {
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) await loadOcr();
    } catch (err) {
      console.warn('Bonerkennung noch nicht offline verfügbar:', err);
    }
  }, delay);
}
