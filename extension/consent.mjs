const site = document.getElementById('site');
const allow = document.getElementById('allow');
const deny = document.getElementById('deny');
const status = document.getElementById('status');
const info = await chrome.runtime.sendMessage({ action: 'consent-info' });
if (info?.success) {
  site.textContent = info.origin;
  if (info.resource === 'profile') document.getElementById('scope').textContent = 'academic profile and contact details';
  allow.disabled = false;
} else {
  status.textContent = 'Start the connection from AUMS UI.';
}
for (const button of [allow, deny]) button.addEventListener('click', async () => {
  allow.disabled = true;
  deny.disabled = true;
  const response = await chrome.runtime.sendMessage({ action: 'consent', allow: button === allow });
  if (!response?.success) status.textContent = response?.error ?? 'Could not complete the connection. Return to AUMS UI and retry.';
  else window.close();
});