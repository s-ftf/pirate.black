const assert = require('node:assert/strict');

module.exports = async function checkReserve(page, site) {
  const endpoint = 'https://pirate.watch/api/v1/stats/supply';
  const target = '1000000000000000';
  const observed_at = new Date(Date.now() - 60000).toISOString();
  const original = {observed_at, balance_zat: target, note_count: 1, original_note_present: true, unchanged: true};
  const missing = {observed_at, balance_zat: null, note_count: 0, original_note_present: false, unchanged: false};
  let supply;
  await page.route(endpoint, route => route.fulfill({
    headers: {'Access-Control-Allow-Origin': '*'}, json: supply
  }));

  async function check(varrr, health, amount) {
    supply = {updated_at: new Date().toISOString(), varrr_locked_zat: varrr ? varrr.balance_zat : target, varrr};
    await page.goto(site + 'varrr.html');
    const monitor = page.locator(`[data-reserve-monitor][data-health="${health}"]`);
    await monitor.waitFor();
    assert.equal(await monitor.locator('[data-stat="locked"]').innerText(), amount);
    assert.equal(await monitor.locator('.varrr-monitor-check').isVisible(), health === 'matched');
    if (varrr) assert.equal(await monitor.locator('time').getAttribute('datetime'), varrr.observed_at);
    await page.evaluate(() => sessionStorage.removeItem('pirate-supply-v2'));
  }

  await check(original, 'matched', '10,000,000');
  await check(missing, 'missing', '—');
  assert.equal(await page.locator('[data-reserve-result]').innerText(), 'Original reserve note not observed');
  assert.equal(await page.locator('.varrr-monitor-warning').evaluate(node => getComputedStyle(node).visibility), 'visible');
  // A replacement note with the same amount cannot verify the original.
  await check({...missing, note_count: 1, balance_zat: target}, 'missing', '10,000,000');
  await check({...original, unchanged: false, note_count: 2}, 'changed', '10,000,000');
  await check({...original, unchanged: false, note_count: 2, balance_zat: '1000000000000001'}, 'above', '10,000,000.00000001');
  await check({...original, observed_at: new Date(Date.now() - 600000).toISOString()}, 'stale', '—');
  await check(undefined, 'unavailable', '—');
  await page.unroute(endpoint);
  console.log('Verified vARRR reserve observations, changed notes, stale data and unavailable balances.');
};
