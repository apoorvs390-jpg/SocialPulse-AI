// Fire-and-forget request; the server sends the notice to the signed-in user's own address only.
export const notifyPasswordChanged = () =>
  fetch('/api/account/notify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'password_changed' }) }).catch(() => {});
