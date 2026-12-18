import test from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveEventLogCount,
    shouldShowEventLogEmptyState,
} from '../../src/components/eventLogHelpers.js';

test('日志摘要计数：结构化事件优先于传统 log', () => {
    // 两类都有时，渲染链路只用结构化事件，计数必须一致，否则摘要会与内容不符
    assert.equal(resolveEventLogCount([{ id: 'e1' }, { id: 'e2' }], [{ id: 'l1' }]), 2);
});

test('日志摘要计数：无结构化事件时退回传统 log', () => {
    assert.equal(resolveEventLogCount([], [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }]), 3);
    assert.equal(resolveEventLogCount(null, [{ id: 'l1' }]), 1);
});

test('日志摘要计数：输入非法时不抛错并返回 0', () => {
    assert.equal(resolveEventLogCount(undefined, undefined), 0);
    assert.equal(resolveEventLogCount('not-an-array', 42), 0);
    assert.equal(resolveEventLogCount({}, []), 0);
});

test('空态判定：任意一类有内容都不算空', () => {
    // 回归护栏：曾经空态分支只看传统 log，
    // 导致"有结构化事件但 log 为空"时误判为空态，把真实事件盖掉。
    assert.equal(shouldShowEventLogEmptyState([], []), true);
    assert.equal(shouldShowEventLogEmptyState(null, null), true);
    assert.equal(shouldShowEventLogEmptyState([{ id: 'e1' }], []), false);
    assert.equal(shouldShowEventLogEmptyState([], [{ id: 'l1' }]), false);
});
