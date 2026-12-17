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
	let deadline;
	const notifier = {};
	const core = { plugins: {}, ui: { notifier: {} } };
	const context = {
		Grommunio: { plugins: { maps: {} }, core, onReady() {} },
		Ext: { apply: Object.assign, id: () => 1, value: (value, fallback) => value ?? fallback,
			namespace() {}, reg() {}, preg() {}, isDefined: value => value !== undefined, emptyFn() {}, extend: (_, prototype) => prototype },
		_: text => text,
		container: {
			getNotifier: () => notifier,
			getSettingsModel: () => ({ get: path => path.endsWith('/default') ? 'test' : undefined })
		},
		URL, URLSearchParams,
		AbortController,
		Date: { now: () => now },
		setTimeout(callback, delay) {
			if (delay === 15000) {
				deadline = callback;
				return callback;
			}
			if (delay <= 1000) {
				now += delay;
				callback();
			}
		},
		clearTimeout(id) { if (deadline === id) deadline = null; },
		L: {
			marker: coords => ({
				bindPopup() { return this; },
				addTo(group) { group.points.push(Array.from(coords)); }
			})
		}
	};
	vm.createContext(context);
	for (const path of ['../js/external/geosearch.umd.js',
		'../../../client/grommunio/core/plugins/RecordComponentUpdaterPlugin.js',
		'../../../client/grommunio/core/ui/notifier/Notifier.js']) {
		vm.runInContext(readFileSync(__dirname + '/' + path, 'utf8'), context);
	}
	Object.assign(notifier, core.ui.notifier.Notifier, { availablePlugins: {} });
	notifier.registerPlugin('test', { notify: (...args) => notices.push(args) });
	vm.runInContext(readFileSync(process.env.MAPS_JS || __dirname + '/../js/MapsTab.js', 'utf8'), context);
	const prototype = context.Grommunio.plugins.maps.MapsTab;
	prototype.superclass = { constructor(config) { Object.assign(this, config); }, onRender() {}, onDestroy() {} };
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
	return { panel, calls, notices, context, advance: ms => { now += ms; },
		timeout: () => deadline(), drain: () => prototype.geocoder.queue };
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

test('bundled GeoSearch forwards abort and a stalled fetch cannot block another panel', async () => {
	const { context, panel, timeout, notices, drain } = setup();
	const stalled = panel();
	const next = panel();
	let signal;
	context.fetch = (url, options) => {
		signal = options.signal;
		return new Promise(() => {}); // Deliberately ignore cancellation.
	};
	stalled.provider = new context.GeoSearch.OpenStreetMapProvider();
	stalled.update(record({ home_address: 'Delayed' }), true);
	next.update(record({ home_address: 'Next' }), true);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(signal.aborted, false);
	timeout();
	assert.equal(signal.aborted, true);
	await drain();
	assert.deepEqual(next.map.view, [[0, 1]]);
	assert.equal(notices.length, 1);
	assert.deepEqual(notices[0].slice(0, 2), ['error.maps', 'Home Address']);
	assert.equal(stalled.geocoder.cache.has('delayed'), false);
});

test('record updater delivers initial contact after render, switches and reactivates', async () => {
	const { context, panel, drain, notices } = setup();
	const tab = panel();
	tab.constructor({});
	const map = tab.map;
	let resized = false;
	map.invalidateSize = () => { resized = true; };
	const events = {};
	const rootEvents = {};
	const first = record({ home_address: 'First' });
	const second = record({ home_address: 'Second' });
	const root = { recordComponentPlugin: { getActiveRecord: () => first } };
	tab.rootContainer = root;
	tab.layout = {};
	tab.on = (event, fn, scope) => { events[event] = fn.bind(scope); };
	tab.mon = (target, handlers) => Object.assign(rootEvents, handlers);
	tab.map = null;
	tab.createGmap = () => map;
	context.L.featureGroup = () => ({ addTo: () => tab.markers });
	const updater = Object.create(context.Grommunio.core.plugins.RecordComponentUpdaterPlugin);
	updater.init(tab);
	tab.update(first, true);
	tab.onRender();
	let requests = 0;
	context.fetch = async () => {
		requests++;
		return { json: async () => [{ lat: '50', lon: String(requests), boundingbox: [49, 51, 0, 3] }] };
	};
	events.afterlayout();
	await drain();
	assert.deepEqual(map.view, [[50, 1]]);
	rootEvents.setrecord.call(updater, root, second);
	await drain();
	assert.deepEqual(map.view, [[50, 2]]);
	tab.listeners.activate.call(tab.listeners.scope);
	assert.equal(resized, true);
	assert.deepEqual(map.view, [[50, 2]]);
	rootEvents.activate.call(updater, root);
	await drain();
	assert.deepEqual(map.view, [[50, 2]]);
	assert.equal(requests, 2);
	assert.deepEqual(notices, []);
});

test('destroy during a request removes the map and suppresses late notifications', async () => {
	const { panel, drain, notices } = setup();
	const tab = panel();
	let removed = false;
	let fail;
	tab.map.remove = () => { removed = true; };
	tab.provider.search = () => new Promise((resolve, reject) => { fail = reject; });
	tab.update(record({ home_address: 'Active' }), true);
	await Promise.resolve();
	tab.onDestroy();
	fail(new Error('offline'));
	await drain();
	assert.equal(removed, true);
	assert.equal(tab.map, null);
	assert.deepEqual(notices, []);
});

test('misses expire after five minutes and reach the default notifier', async () => {
	const { panel, advance, calls, notices } = setup();
	const tab = panel();
	await tab.showOnMap('Unknown', 'Address');
	advance(299999);
	await tab.showOnMap('Unknown', 'Address');
	assert.equal(calls.length, 1);
	advance(1);
	await tab.showOnMap('Unknown', 'Address');
	assert.equal(calls.length, 2);
	assert.deepEqual(notices[0].slice(0, 2), ['warning.maps', 'Address']);
});

test('preserves rural routes, civic numbers and units alongside mailing addresses', () => {
	const tab = setup().panel();
	for (const [address, expected] of [
		['PO Box 36 STN A', ''],
		['P.O. Box #123', ''],
		['RR 2 Site 4 Comp 5\nOlds AB t4h1p3', 'RR 2 Site 4 Comp 5, Olds AB T4H 1P3'],
		['PO Box 20\n12345 Township Road 512\nAlberta', '12345 Township Road 512, Alberta'],
		['52101 Range Road 220, PO Box 76, Sherwood Park AB', '52101 Range Road 220, Sherwood Park AB'],
		['Apt 4B, 22 Main St, P.O. Box 8', 'Apt 4B, 22 Main St'],
		['Suite 200, 123-456 Centre St', 'Suite 200, 123-456 Centre St'],
		['Rural Route 3, Box 17', 'Rural Route 3, Box 17']
	]) {
		assert.equal(tab.normalizeAddress(address), expected);
	}
});
