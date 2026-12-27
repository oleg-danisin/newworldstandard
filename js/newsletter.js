const form = document.querySelector('.newsletter-form');

form?.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  const status = form.querySelector('.newsletter-message');
  if (button.disabled) return;
  const fields = new FormData(form);
  status.hidden = true;
  status.dataset.error = 'false';
  button.disabled = true;
  button.textContent = 'Subscribing…';
  try {
    const response = await fetch(form.action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fields.get('email'), consent: fields.get('consent') === 'yes', website: fields.get('website') }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.message) throw new Error(data?.error?.message ?? (
      response.status === 429 ? 'Wait a minute and try again.' : 'Signup is temporarily unavailable. Please try again.'
    ));
    status.textContent = data.message;
    form.reset();
  } catch (error) {
    status.textContent = error instanceof TypeError ? 'Could not reach the newsletter signup. Please try again.' : error.message;
    status.dataset.error = 'true';
  } finally {
    status.hidden = false;
    button.disabled = false;
    button.textContent = 'Subscribe';
  }
});
