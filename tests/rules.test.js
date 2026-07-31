import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOffer } from '../cloudflare/worker.js';

test('等于优惠价时成功', () => {
  const result = evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 1, lastOffer: null }, 80);
  assert.equal(result.status, 'success');
});

test('高于优惠价五元以内成功', () => {
  assert.equal(evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 2, lastOffer: 70 }, 85).status, 'success');
  assert.equal(evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 2, lastOffer: 70 }, 85.01).status, 'active');
});

test('出价必须严格递增', () => {
  assert.equal(evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 2, lastOffer: 70 }, 70).valid, false);
});

test('第三次未命中则失败', () => {
  assert.equal(evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 3, lastOffer: 65 }, 70).status, 'failed');
});

test('第一次命中成本价触发彩蛋', () => {
  const result = evaluateOffer({ targetPrice: 80, costPrice: 60, attempt: 1, lastOffer: null }, 60);
  assert.equal(result.special, true);
  assert.equal(result.status, 'active');
});
