// SPDX-License-Identifier: AGPL-3.0-or-later

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const context = {
	Grommunio: { core: {}, plugins: { maps: {} }, onReady() {} },
	Ext: { namespace() {}, reg() {}, extend: (_, methods) => methods },
	_: text => text
};
vm.runInNewContext(readFileSync(process.env.MAPS_JS || __dirname + '/../js/MapsTab.js', 'utf8'), context);
const maps = context.Grommunio.plugins.maps.MapsTab;

test('Canadian queries retain civic, rural and unit details', () => {
	for (const [input, country, expected] of [
		['P.O. Box 43\r\n12345 Township Road 512\r\nOlds\u00a0AB t4h1p3\nCanada', '', '12345 Township Road 512, Olds AB T4H 1P3, Canada'],
		['52101 Range Road 220, PO Box 76, Sherwood Park AB t8a1a1', '', '52101 Range Road 220, Sherwood Park AB T8A 1A1'],
		['RR 2 Site 4 Box 5, Olds, AB, t4h1p3', '', 'RR 2 Site 4 Box 5, Olds, AB, T4H 1P3'],
		['Apt 4B, 22 Main St, PO Box #8', 'CA', 'Apt 4B, 22 Main St'],
		['Suite 200, 123-456 Centre St, PO Box 36 STN A', 'Canada', 'Suite 200, 123-456 Centre St'],
		['PO Box 27', 'Canada', ''],
		['PO Box 27\nCanada', '', ''],
		['12 Box Street, PO Box 9 10 Main St', 'Canada', '12 Box Street, PO Box 9 10 Main St']
	]) {
		assert.equal(maps.contactQuery(input, country), expected);
	}
});

test('foreign and ambiguous addresses pass through byte for byte', () => {
	for (const [input, country] of [
		['PO Box 8\r\nAlbany  NY 12207-1234\nUSA', 'US'],
		['P.O. Box 42\nLondon SW1A 1AA', 'United Kingdom'],
		['Post Office Box 1, 10115 Berlin\nDeutschland', ''],
		['〒100-0001 東京都千代田区', ''],
		['PO Box 27', ''],
		['PO Box 8\nLos Angeles, CA', ''],
		['PO Box 8\nAB d1d1d1', ''],
		['PO Box 8\nAB t4h1p3', 'Australia'],
		['Box Road, t4h1p3', '']
	]) {
		assert.equal(maps.contactQuery(input, country), input);
	}
});

test('contact update uses each country independently and leaves stored fields intact', () => {
	const fields = Object.freeze({
		home_address: 'PO Box 1\nMontréal QC h2x1y4', home_address_country: 'Canada',
		business_address: 'PO Box 2\nSydney NSW 2000', business_address_country: 'Australia'
	});
	const queries = [];
	const tab = Object.assign(Object.create(maps), {
		itemId: 'contact', map: {}, resetMap() {}, showOnMap: query => queries.push(query)
	});
	tab.update({ isOpened: () => true, get: key => fields[key] }, true);
	assert.deepEqual(queries, ['Montréal QC H2X 1Y4', fields.business_address]);
});

test('late results cannot replace the neutral view of an unresolved contact', async () => {
	const notices = [];
	context.container = { getNotifier: () => ({ notify: category => notices.push(category) }) };
	let finish;
	const tab = Object.assign(Object.create(maps), {
		map: { fitWorld() {} }, markers: { clearLayers() {} },
		provider: { search: () => new Promise(resolve => { finish = resolve; }) }
	});
	tab.resetMap();
	const pending = tab.showOnMap('First', 'Home');
	tab.resetMap();
	await tab.showOnMap('', 'Home');
	finish([{ x: 1, y: 2 }]);
	await pending;
	tab.provider.search = async () => { throw new Error('offline'); };
	await tab.showOnMap('Second', 'Home');
	assert.deepEqual(notices, ['warning.maps', 'error.maps']);
});
