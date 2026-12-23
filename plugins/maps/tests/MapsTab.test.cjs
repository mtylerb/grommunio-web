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
		['Post Office Box 8\nRR 2 Site 4 Box 5\nP O Box 9', ''],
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

test('only Canadian countries and complete mailing lines trigger removal', () => {
	for (const country of ['Australia', 'United States', 'France', '', undefined]) {
		const address = 'PO Box 8\r\nOlds AB t4h1p3\r\nCanada';
		assert.equal(maps.mapQuery(address, 'PO Box 8', 'Olds', country), address);
	}
	for (const street of ['PO Box 8, 10 Main St', 'POBox 8', 'PO Box8',
		'PO Box 3 #2', '  10 Main St\nSuite 2', undefined]) {
		const address = (street || '') + '\r\nOlds\u00a0AB t4h1p3\r\nCanada';
		assert.equal(maps.mapQuery(address, street, 'Olds', 'Canada'), address);
	}
});

test('contact and directory box-only streets never reach the provider, even with a locality', async () => {
	const queries = [];
	const tab = Object.assign(Object.create(maps), {
		itemId: 'contact', map: {}, markers: { clearLayers() {} },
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
	update({ street_address: 'RR2 Site 4 Box 5', country: 'Canada', locality: 'Olds' });
	assert.deepEqual(queries, [fields.business_address, '10 Main St Olds AB Canada']);
});

test('Vienna and tile settings match the intended initial view', () => {
	const map = { setView(coords, zoom) {
		assert.deepEqual(Array.from(coords), [48.23185800542299, 16.412903051527447]);
		assert.equal(zoom, 13);
		return this;
	} };
	context.L = {
                Icon: { Default: {} },
		map: () => map,
		tileLayer(url, options) {
			assert.equal(url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
			assert.equal(options.referrerPolicy, 'strict-origin-when-cross-origin');
			return { addTo() {} };
		}
	};
	assert.equal(maps.createGmap(), map);
});

test('the current physical destination gets the original marker, popup and zoom', async () => {
	const views = [];
	const markers = [];
	context.L = {
                Icon: { Default: {} }, marker: coords => ({
		addTo() { markers.push(Array.from(coords)); return this; },
		bindPopup(title) { assert.equal(title, 'Home'); }
	}) };
	let finish;
	const tab = Object.assign(Object.create(maps), {
		map: { setView(coords, zoom) { views.push([Array.from(coords), zoom]); } },
		markers: { clearLayers() {} },
		provider: { search: () => new Promise(resolve => { finish = resolve; }) }
	});
	tab.clearMarkers();
	const pending = tab.showOnMap('First', 'Home');
	tab.clearMarkers();
	tab.provider.search = () => [{ x: -114, y: 51 }, { x: 1, y: 2 }];
	await tab.showOnMap('10 Main St Olds AB Canada', 'Home');
	finish([{ x: 1, y: 2 }]);
	await pending;
	assert.deepEqual(markers, [[51, -114]]);
	assert.deepEqual(views, [[[51, -114], 6]]);
});

test('expanded Canadian mailing formats match Admin Web', {
        skip: !process.env.ADMIN_WEB_SOURCE
}, () => {
        const adminSource = readFileSync(
                process.env.ADMIN_WEB_SOURCE,
                'utf8'
        );

        const start = adminSource.indexOf('const poBoxLine =');
        const end = adminSource.indexOf('\n  return (', start);

        assert.ok(start >= 0 && end > start);

        const adminLogic = adminSource.slice(start, end)
                .replace('streetLines: string[]', 'streetLines')
                .replace('(line: string)', '(line)');

        const adminQuery = vm.runInNewContext(
                '(function(streetaddress, locality, stateorprovince, postalcode, country) {' +
                adminLogic + '\nreturn mapLocation;\n})'
        );

        const city = 'Holden';
        const province = 'AB';
        const postal = 'T0B 2C0';
        const locality = [city, province, postal].join(' ');
        const physical = '123 Main Street';

        const mailingLines = [
                'PO Box 123',
                'P.O. Box 123',
                'P O Box 123',
                'Post Office Box 123',
                'Box 123',
                'PO Box #123A',
                'PO Box 123 Station Main',
                'PO Box 123 Stn Main',
                'Case postale 123',
                'C.P. 123',
                'CP 123 Succursale A',
                'CP 123 Succursale Québec',
                'PO Box 123 STN A',
                'RR2 Site 4 Box 5',
                'RR 2',
                'Rural Route 2',
                'Site 4 Comp 12',
                'RR 2 Site 4 Box 5',
                'Site 4 Box 5',
                'Comp 12',
                'Compartment 12',
                'R.R. #2, Site 4, Box 5'
        ];

        const countries = [
                'Canada', 'canada', 'CANADA',
                'CA', 'CAN', ' ca ', ' Canada '
        ];

        for (const country of countries) {
                for (const box of mailingLines) {
                        for (const street of [
                                box + '\n' + physical,
                                physical + '\r\n' + box,
                                box + '\n\n' + physical + '\n' + box
                        ]) {
                                const expected = physical + ' ' + locality + ' Canada';

                                assert.equal(
                                        maps.mapQuery(street, street, locality, country),
                                        expected,
                                        street
                                );

                                assert.equal(
                                        adminQuery(street, city, province, postal, country),
                                        expected,
                                        street
                                );
                        }

                        assert.equal(
                                maps.mapQuery(box, box, locality, country),
                                ''
                        );

                        assert.equal(
                                adminQuery(box, city, province, postal, country),
                                ''
                        );
                }
        }

        for (const street of [
                '123 Box Road',
                'Box Canyon Road',
                'NW25-38-21W5',
                'RR 2 Road',
                'Site 4 Main Street',
                '12345 Township Road 492',
                '12345 Range Road 164',
                'PO Box 8, 10 Main St'
        ]) {
                const original = street + ' ' + locality + ' Canada';

                assert.equal(
                        maps.mapQuery(original, street, locality, 'Canada'),
                        original
                );

                assert.equal(
                        adminQuery(street, city, province, postal, 'Canada'),
                        street + ' ' + city + ' Canada'
                );
        }

        for (const country of [
                'Australia', 'United States', 'France', ''
        ]) {
                const street = 'PO Box 123';
                const original = street + ' ' + locality + ' ' + country;

                assert.equal(
                        maps.mapQuery(original, street, locality, country),
                        original
                );

                assert.equal(
                        adminQuery(street, city, province, postal, country),
                        street + ' ' + city + ' ' + country
                );
        }
});

test('failed and invalid geocoding results do not create markers', async () => {
        const tab = Object.assign(Object.create(maps), {
                map: {
                        setView() {
                                assert.fail('Unexpected map movement');
                        }
                },
                markers: { clearLayers() {} },
                provider: {
                        search: async () => {
                                throw new Error('Network unavailable');
                        }
                }
        });

        context.L = {
                Icon: { Default: {} },
                marker() {
                        assert.fail('Unexpected marker');
                }
        };

        tab.clearMarkers();

        await tab.showOnMap('10 Main Street', 'Home');

        for (const results of [
                [],
                null,
                [{ x: NaN, y: 51 }],
                [{ x: -114, y: Infinity }],
                [{ x: 181, y: 51 }],
                [{ x: -114, y: 91 }]
        ]) {
                tab.provider.search = async () => results;
                await tab.showOnMap('10 Main Street', 'Home');
        }
});

test('Canadian rural mailing lines are removed without changing physical addresses', () => {
        const locality = 'Holden AB T0B 2C0';
        for (const mailing of ['RR2 Site 4 Box 5', 'RR 2', 'Rural Route 2', 'Site 4 Comp 12',
                'Site 4 Box 5', 'Comp 12', 'Compartment 12', 'R.R. #2, Site 4, Box 5']) {
                for (const physical of ['5239 51 Ave', '52101 Range Road 220',
                        '12345 Township Road 492', 'NW25-38-21W5']) {
                        const street = physical + '\r\n' + mailing;
                        assert.equal(maps.mapQuery(street, street, locality, 'Canada'),
                                physical + ' ' + locality + ' Canada');
                }
                assert.equal(maps.mapQuery(mailing, mailing, locality, 'CA'), '');
                assert.equal(maps.mapQuery(mailing, mailing, locality, 'Australia'), mailing);
        }
        for (const street of ['NW25-38-21W5', 'RR 2 Road', 'Site 4 Main Street',
                '123 Box Road', '52101 Range Road 220', '12345 Township Road 492']) {
                assert.equal(maps.mapQuery(street, street, locality, 'Canada'), street);
        }
});
