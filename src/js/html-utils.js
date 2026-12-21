/**
 * HTML Utility Functions
 * @license GPL-3.0-or-later
 */

/**
 * Escape HTML special characters to prevent XSS attacks.
 * Escapes all five significant characters (& < > " ') so the result is
 * safe in both element content and quoted attribute values.
 * @param {string} text - Text to escape
 * @returns {string} - Escaped HTML string
 */
export function escapeHtml(text) {
  if (text == null || text === '') return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validate Service Worker message against allowlist of expected types
 * @param {MessageEvent} event - Message event from Service Worker
 * @param {string[]} allowedTypes - Array of allowed message types
 * @returns {boolean} - True if message is valid
 */
/**
 * Every message the app's own service worker sends: the cache's clearing,
 * its word that a new version took over (sent on a fresh visit, once), and
 * its question when one of the page's files is gone from the host.
 */
export const SERVICE_WORKER_MESSAGE_TYPES = [
  'CACHE_CLEARED',
  'SW_UPDATED',
  'STALE_FILE',
];

export function isValidServiceWorkerMessage(event, allowedTypes) {
  if (!event || !event.data || typeof event.data !== 'object') {
    return false;
  }

  // Validate message type is in allowlist
  if (!allowedTypes.includes(event.data.type)) {
    return false;
  }

  return true;
}

/**
 * Setup character counter for textarea with validation and visual feedback
 * @param {HTMLTextAreaElement} textarea - The textarea element
 * @param {HTMLElement} counterElement - Element to display count
 * @param {HTMLElement} counterContainer - Container element with counter class
 * @param {Object} options - Configuration options
 * @param {number} [options.maxLength=5000] - Maximum allowed length
 * @param {number} [options.warningThreshold=4500] - Length to show warning
 * @param {HTMLElement} [options.submitButton] - Button to disable when over limit
 * @param {Function} [options.onValidChange] - Callback when validation state changes
 */
export function setupNotesCounter(
  textarea,
  counterElement,
  counterContainer,
  options = {}
) {
  const {
    maxLength = 5000,
    warningThreshold = 4500,
    submitButton = null,
    onValidChange = null,
  } = options;

  const updateCounter = () => {
    const length = textarea.value.length;
    counterElement.textContent = length;

    // Update visual feedback
    counterContainer.classList.remove('error', 'warning');

    let isValid = true;

    if (length > maxLength) {
      counterContainer.classList.add('error');
      if (submitButton) submitButton.disabled = true;
      isValid = false;
    } else if (length > warningThreshold) {
      counterContainer.classList.add('warning');
      isValid = true;
    }

    if (onValidChange) {
      onValidChange(isValid, length);
    }
  };

  textarea.addEventListener('input', updateCounter);
  updateCounter();

  return () => {
    textarea.removeEventListener('input', updateCounter);
  };
}
