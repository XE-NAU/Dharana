// Runs inside the web page. It cannot use anything from outside this function.
// The colour goes straight to background.js, because the popup may be gone by the time a pixel is clicked.
async function pickInPage() {
  if (!window.EyeDropper) return 'no-eyedropper';
  const began = Date.now();
  try {
    const result = await new EyeDropper().open();
    chrome.runtime.sendMessage({ type: 'picked', hex: result.sRGBHex, host: location.hostname });
    return 'picked';
  } catch (error) {
    // Escape ends the eyedropper with AbortError. An ending that comes at once means it never opened.
    if (error.name === 'AbortError' && Date.now() - began > 300) return 'cancelled';
    chrome.runtime.sendMessage({ type: 'pick-failed' });
    return 'failed';
  }
}

// Runs the browser's eyedropper in a tab and says how it ended:
// 'picked', 'cancelled', 'failed', 'no-eyedropper', or 'blocked' for a page where extensions may not run.
export async function startPick(tabId) {
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: pickInPage });
    return frame.result || 'blocked';
  } catch {
    return 'blocked';
  }
}
