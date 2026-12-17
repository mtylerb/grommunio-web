// SPDX-License-Identifier: AGPL-3.0-or-later

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function setup()
{
	const notices = [];
	const calls = [];
	let now = 0;
	const context = {
		Grommunio: { plugins: { maps: {} }, core: {}, onReady() {} },
		Ext: { namespace() {}, reg() {}, emptyFn() {}, extend: (_, prototype) => prototype },
		_: text => text,
		container: { getNotifier: () => ({ notify: (...args) => notices.push(args) }) },
		AbortController,
		Date: { now: () => now },
		setTimeout(callback, delay) {
			if (delay <= 1000) {
				now += delay;
				callback();
			}
		},
		clearTimeout() {},
		L: {
			marker: coords => ({
				bindPopup() { return this; },
				addTo(group) { group.points.push(Array.from(coords)); }
			})
		}
	};
	vm.runInNewContext(readFileSync(process.env.MAPS_JS || __dirname + '/../js/MapsTab.js', 'utf8'), context);
	const prototype = context.Grommunio.plugins.maps.MapsTab;
	function panel(itemId = 'contact')
	{
		return Object.assign(Object.create(prototype), {
			itemId,
			markers: {
				clearLayers() { this.points = []; },
				getBounds() { return this.points.slice(); }
			},
			map: {
				stop() { return this; },
				fitWorld() { this.view = []; },
				fitBounds(points, options) { this.view = points; this.zoom = options.maxZoom; }
			},
			provider: {
				search({ query }) {
					calls.push([query, now]);
					if (query === 'Offline') {
						throw new Error('offline');
					}
					return query === 'Unknown' ? [] : [{ x: calls.length, y: 0 }];
				}
			}
		});
	}
	return { panel, calls, notices, drain: () => prototype.geocoder.queue };
}

function record(fields)
{
	return { isOpened: () => true, get: key => fields[key] };
}

test('normalizes query copies and fits only successful markers', async () => {
	const { panel, calls, notices, drain } = setup();
	const tab = panel();
	const fields = Object.freeze({
		home_address: 'P.O. Box 12\r\n1 Rue du Port\nMontréal\u00a0QC h2x1y4\nCanada',
		business_address: '5 Main St, PO Box #42, Albany NY 12207-1234, USA',
		other_address: 'Unknown'
	});
	tab.update(record(fields), true);
	await drain();
	assert.deepEqual(calls, [
		['1 Rue du Port, Montréal QC H2X 1Y4, Canada', 0],
		['5 Main St, Albany NY 12207-1234, USA', 1000],
		['Unknown', 2000]
	]);
	assert.deepEqual(tab.map.view, [[0, 1], [0, 2]]);
	assert.equal(tab.map.zoom, 16);
	assert.equal(notices[0][0], 'warning.maps');
	tab.update(record({ home_address: 'Post Office Box 123' }), true);
	await drain();
	assert.deepEqual(tab.map.view, []);
	assert.equal(calls.length, 3);
	assert.equal(notices.length, 2);
});

test('shares cache and request spacing, retries errors and evicts old entries', async () => {
	const { panel, calls, notices, drain } = setup();
	const tab = panel('abuser');
	tab.update(record({ street_address: 'Straße 12', locality: 'Köln', country: 'Deutschland' }), true);
	const other = panel();
	other.update(record({ home_address: 'Straße 12, Köln, Deutschland', business_address: 'Offline' }), true);
	await drain();
	assert.deepEqual(calls, [['Straße 12, Köln, Deutschland', 0], ['Offline', 1000]]);
	assert.equal(notices[0][0], 'error.maps');
	await other.showOnMap('Offline', 'Address');
	assert.equal(calls.length, 3);
	for (let i = 0; i < 100; i++) {
		await other.search(String(i), other.generation);
	}
	assert.equal(other.geocoder.cache.size, 100);
	assert.equal(other.geocoder.cache.has('straße 12, köln, deutschland'), false);
});

test('discard late responses and skip old queued addresses', async () => {
	const { panel, notices, drain } = setup();
	const tab = panel();
	let finish;
	const queries = [];
	tab.provider.search = ({ query }) => {
		queries.push(query);
		return new Promise(resolve => { finish = resolve; });
	};
	tab.update(record({ home_address: 'Old', other_address: 'Skipped' }), true);
	await Promise.resolve();
	tab.update(record({ home_address: 'New' }), true);
	finish([{ x: 1, y: 2 }]);
	await new Promise(resolve => setImmediate(resolve));
	finish([{ x: 3, y: 4 }]);
	await drain();
	assert.deepEqual(queries, ['Old', 'New']);
	assert.deepEqual(tab.map.view, [[4, 3]]);
	assert.deepEqual(notices, []);
});

test('keeps international ordering, inline streets and postal codes', () => {
	const tab = setup().panel();
	assert.equal(tab.normalizeAddress('P O Box 42 10 Main St\nBoston MA 02110'), '10 Main St, Boston MA 02110');
	assert.equal(tab.normalizeAddress('10115 Berlin\r\nDeutschland'), '10115 Berlin, Deutschland');
	assert.equal(tab.normalizeAddress('〒100-0001 東京都千代田区'), '〒100-0001 東京都千代田区');
	assert.equal(tab.normalizeAddress('PO Box123, P.O. Box No. 42'), '');
});
