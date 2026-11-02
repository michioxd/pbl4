// Run: node test\web_ui.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'include', 'web_ui.h'), 'utf8');
const elements = new Map([...html.matchAll(/<\w+\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(([tag, id]) => [id, {
  value: '', checked: false, textContent: '', name: /\bname="([^"]+)"/.exec(tag)?.[1],
  add() {}, querySelector() { return { disabled: false }; }
}]));
const flags = ['awb', 'advancedAwb', 'manualAwb', 'aec', 'imageNight', 'agc', 'gma', 'lenc', 'hmirror', 'vflip', 'bpc', 'wpc'];
elements.get('image').querySelectorAll = () => flags.map(id => elements.get(id));
const requests = [];
let scheduled, statusRequests = 0;
const timers = new Set();
const status = {
  resolutions: ['QVGA'], resolution: 'QVGA', quality: 12, flash_brightness: 128,
  web_username: 'admin', image: Object.fromEntries(['brightness', 'contrast', 'saturation', 'sharpness', 'denoise', 'exposure', 'gainceiling', 'manual_exposure', 'manual_gain'].map(key => [key, 0]))
};
for (const id of flags) status.image[elements.get(id).name] = false;
const context = vm.createContext({
  document: { getElementById: id => elements.get(id) ?? null },
  location: { hostname: '192.168.4.1' }, Option: function () {},
  FormData: class { *[Symbol.iterator]() {} }, URLSearchParams, confirm: () => true,
  setTimeout(callback, delay) { assert.equal(delay, 4000); scheduled = callback; timers.add(callback); return callback; },
  clearTimeout(timer) { timers.delete(timer); },
  fetch: async (url, options) => {
    if (url === '/api/status') statusRequests++;
    if (options?.method === 'POST') requests.push({ url, data: options.body });
    return { ok: true, json: async () => status, text: async () => 'Applied' };
  }
});
vm.runInContext(html.split('<script>')[1].split('</script>')[0], context);
(async () => {
  assert.equal(timers.size, 0);
  const first = vm.runInContext('refresh()', context);
  assert.equal(first, vm.runInContext('refresh()', context));
  assert.equal(statusRequests, 1);
  await first;
  assert.equal(timers.size, 1);
  const next = scheduled();
  assert.equal(timers.size, 0);
  assert.equal(statusRequests, 2);
  await next;
  assert.equal(timers.size, 1);
  assert.equal(elements.get('web_username').value, 'admin');
  assert.ok(!elements.has('night'));
  elements.get('imageNight').checked = true;
  for (const id of ['camera', 'image']) {
    await elements.get(id).onsubmit({ preventDefault() {}, target: elements.get(id) });
    assert.equal(requests.at(-1).data.get('night'), id === 'image' ? '1' : null);
    assert.equal(elements.get('message').textContent, 'Applied');
  }
  for (const id of flags) assert.equal(requests.at(-1).data.get(elements.get(id).name), id === 'imageNight' ? '1' : '0');
  assert.ok(!elements.get('status').textContent.startsWith('Device unavailable:'));
  let submissions = 0;
  for (const id of ['camera', 'image']) {
    elements.get(id).requestSubmit = () => submissions++;
    elements.get('autoApply').checked = false;
    elements.get(id).onchange();
    const before = submissions;
    elements.get('autoApply').checked = true;
    elements.get(id).onchange();
    assert.equal(submissions, before + 1);
  }
  assert.equal(elements.get('network').onchange, undefined);
  const form = elements.get('camera');
  const firstSubmit = form.onsubmit({ preventDefault() {}, target: form });
  await form.onsubmit({ preventDefault() {}, target: form });
  const beforeQueued = submissions;
  await firstSubmit;
  assert.equal(submissions, beforeQueued + 1);
  await elements.get('reboot').onclick();
  assert.equal(requests.at(-1).url, '/api/reboot');
  context.confirm = () => false;
  const beforeCancel = requests.length;
  await elements.get('reboot').onclick();
  assert.equal(requests.length, beforeCancel);
  console.log('PASS: refresh, forms, auto apply queue, reboot confirmation');
})().catch(error => { console.error(error); process.exitCode = 1; });
