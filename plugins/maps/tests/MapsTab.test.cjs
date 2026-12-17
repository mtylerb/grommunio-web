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

// Expected street values follow the Admin Web mapLocation examples.
test('Canadian PO Box lines leave only the physical street for geocoding', () => {
	for (const [street, physical] of [
		['PO Box 12\n52101 Range Road 220', '52101 Range Road 220'],
		['  Suite 4 \r\n P.O. Box # 42A \r\n\r\n 123 Township Road 512 ', 'Suite 4, 123 Township Road 512'],
		['Post Office Box 8\nRR 2 Site 4 Box 5\nP O Box 9', 'RR 2 Site 4 Box 5'],
		['p.o. box 1b\nApt 2, 10 Main St', 'Apt 2, 10 Main St'],
		['PO Box 123', ''],
		['  Post  Office Box #7 \r\n\nP. O. Box 8A', '']
	]) {
		const locality = 'Olds AB t4h1p3';
		const original = street + ' ' + locality + ' Canada';
		const expected = physical ? physical + ' ' + locality + ' Canada' : '';
		assert.equal(maps.mapQuery(original, street, locality, 'Canada'), expected);
	}
});

test('only the exact country and complete street lines trigger removal', () => {
	for (const country of ['CA', 'CAN', 'canada', 'Australia', '', undefined]) {
		const address = 'PO Box 8\r\nOlds AB t4h1p3\r\nCanada';
		assert.equal(maps.mapQuery(address, 'PO Box 8', 'Olds', country), address);
	}
	for (const street of ['PO Box 8, 10 Main St', 'PO Box 8 STN A', 'POBox 8', 'Box 17',
		'PO Box8', 'PO Box 3 #2', '  10 Main St\nSuite 2', undefined]) {
		const address = (street || '') + '\r\nOlds\u00a0AB t4h1p3\r\nCanada';
		assert.equal(maps.mapQuery(address, street, 'Olds', 'Canada'), address);
	}
});

test('contact and directory box-only streets never reach the provider, even with a locality', async () => {
	const queries = [];
	const notices = [];
	context.container = { getNotifier: () => ({ notify: category => notices.push(category) }) };
	const tab = Object.assign(Object.create(maps), {
		itemId: 'contact', map: { fitWorld() {} }, markers: { clearLayers() {} },
		provider: { search: ({ query }) => { queries.push(query); return []; } }
	});
	const update = fields => tab.update({ isOpened: () => true, get: key => fields[key] }, true);
	const fields = Object.freeze({
		home_address: 'PO Box 1\nOlds AB\nCanada', home_address_street: 'PO Box 1',
		home_address_city: 'Olds', home_address_state: 'AB', home_address_country: 'Canada',
		business_address: 'PO Box 2\r\nSydney NSW 2000', business_address_street: 'PO Box 2',
		business_address_country: 'Australia',
		other_address: 'PO Box 3\n10 Main St\nOlds AB\nCanada', other_address_street: 'PO Box 3\n10 Main St',
		other_address_city: 'Olds', other_address_state: 'AB', other_address_country: 'Canada'
	});
	update(fields);
	await Promise.resolve();
	tab.itemId = 'abuser';
	update({ street_address: 'Post Office Box 4', country: 'Canada', locality: 'Olds' });
	assert.deepEqual(queries, [fields.business_address, '10 Main St Olds AB Canada']);
	assert.equal(notices.length, 4);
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
