// The workflows that live on this desktop, for the Workflows page: what they
// are, and a look at them every two seconds while that page is open.
(() => {
  const { call } = sprite;
  let data = null, error = '', shown = '', loading = false;

  // Returns whether the answer changed since the last look; looks never overlap.
  async function load() {
    if (loading) return false;
    loading = true;
    try {
      let all = null, err = '';
      try { all = await call('machine_workflows'); } catch (e) { err = String(e); }
      const now = JSON.stringify(all) + '\n' + err;
      if (now === shown) return false;
      shown = now;
      data = all;
      error = err;
      return true;
    } finally { loading = false; }
  }

  const outcome = r => r.state === 'waiting' ? 'Waiting for your yes' : r.state === 'running' ? 'Under way' : sprite.cards.cap(r.outcome);
  const by = r => r.started_by === 'file' ? 'a file' : r.started_by === 'time' ? 'the clock' : 'you';

  sprite.machine = { load, outcome, by, get data() { return data; }, get error() { return error; } };
})();
