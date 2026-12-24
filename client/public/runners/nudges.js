// Runs in the Android app's background runner (no web view, no DOM): asks the server about
// every hour whether the assistant has something to say. Started and stopped by NudgeService.
// Every handler has to call resolve() or reject().

const read = (key) => {
  const entry = CapacitorKV.get(key);
  return entry ? entry.value : undefined;
};

const forget = () => ['url', 'token'].forEach((key) => CapacitorKV.remove(key));

addEventListener('start', (resolve, reject, args) => {
  CapacitorKV.set('url', args.url);
  CapacitorKV.set('token', args.token);
  resolve();
});

addEventListener('stop', async (resolve) => {
  const url = read('url');
  const token = read('token');
  forget();
  try {
    if (token) await fetch(url, { method: 'DELETE', headers: { 'X-Nudge-Token': token } });
  } catch (error) {
    // Offline: the token stays valid, but nobody has it any more.
  }
  resolve();
});

addEventListener('check', async (resolve, reject) => {
  try {
    const token = read('token');
    if (!token) return resolve();
    const response = await fetch(read('url'), { headers: { 'X-Nudge-Token': token } });
    if (response.status === 403) {
      forget(); // revoked
    } else if (response.ok) {
      const { nudge } = await response.json();
      if (nudge && String(nudge.id) !== read('shown')) {
        CapacitorKV.set('shown', String(nudge.id));
        CapacitorNotifications.schedule([
          {
            id: 1,
            title: nudge.title,
            body: nudge.body,
            channelId: 'assistant',
            smallIcon: 'ic_stat_librete',
            actionTypeId: 'nudge',
            autoCancel: true,
          },
        ]);
      }
    }
    resolve();
  } catch (error) {
    reject(error);
  }
});
