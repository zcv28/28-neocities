// swaps a screenshot that fails to load for a "missing" status, along with its link
function showMissing(image) {
  const placeholder = document.createElement('div');
  const badge = document.createElement('span');

  placeholder.className = 'card-missing';
  placeholder.setAttribute('role', 'img');
  placeholder.setAttribute('aria-label', 'screenshot missing');
  badge.className = 'badge';
  badge.textContent = 'missing';

  placeholder.append(badge);
  image.closest('.card-shot').replaceWith(placeholder);
}

for (const image of document.querySelectorAll('.card-shot img')) {
  // the image may have failed before this script ran
  if (image.complete && !image.naturalWidth) showMissing(image);
  else image.addEventListener('error', () => showMissing(image), { once: true });
}
