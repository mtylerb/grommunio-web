/*
 * SPDX-FileCopyrightText: Copyright 2020 - 2026 grommunio GmbH
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/* global L, GeoSearch */
Ext.namespace('Grommunio.plugins.maps');

/**
* @class Grommunio.plugins.maps.MapsTab
* @extends Ext.Panel
* @xtype maps.contactmapstab
*
* This class is used to create layout of maps tab
* panel of the contact dialog.
*/
Grommunio.plugins.maps.MapsTab = Ext.extend(Ext.Panel, {

	/**
	 * The Leaflet map showing contact addresses.
	 */
	map: undefined,

	/**
	 * The openstreetmap query provider
	 */
	provider: null,

	mapID: 0,

	/**
	 * @constructor
	 * @param {Object} config configuration object.
	 */
	constructor: function(config)
	{
		config = config || {};
		config.plugins = Ext.value(config.plugins, []);
		config.plugins.push('grommunio.recordcomponentupdaterplugin');

		this.mapID = Ext.id();

		Ext.apply(config, {
			id: 'map' + this.mapID,
			xtype   : 'container',
			// #TRANSLATORS: The map of earth
			title   : _('Map'),
			cls: 'map' + this.mapID,
			//proper body style for rendering maps
			listeners: {
				resize: this.resizeMap,
				activate: this.resizeMap,
				scope: this
			}
		});

		Grommunio.plugins.maps.MapsTab.superclass.constructor.call(this, config);
		
	},


	/**
	 * Called during rendering of the tab. This will initialize the {@link #map} using
	 * {@link #createGmap} and {@link #markers}.
	 * @private
	 */
	onRender: function()
	{
		Grommunio.plugins.maps.MapsTab.superclass.onRender.apply(this, arguments);
		this.map = this.createGmap();
		this.markers = L.featureGroup().addTo(this.map);
		this.provider = new GeoSearch.OpenStreetMapProvider({ params: { limit: 1 } });
	},

	/**
	 * Initiates leaflet, creating maps object
	 * @return {Object} map - leaflet map object.
	 * @private
	 */
	createGmap: function()
	{
		const map = L.map('map' + this.mapID).fitWorld();
		L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			referrerPolicy: 'strict-origin-when-cross-origin',
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
		}).addTo(map);
		return map;
	},

	/**
	 * Event handler for the resize event of the tab. Will make sure the map is also resized correctly.
	 */
	resizeMap: function()
	{
		if ( this.map ) {
			this.map.invalidateSize();
		}
	},

	/**
	 * Normalize only the search string. ContactDetailsParser uses CRLF and NBSP.
	 * Keep the original order for international addresses.
	 */
	normalizeAddress: function(address)
	{
		return address.replace(/[\r\n,]+/g, ',')
			.replace(/\s+/g, ' ')
			.replace(/\b(?:p\.? *o\.?|post office) *box(?:\b|(?=\d)) *(?:(?:no\.? *|# *)?(?:[a-z]*\d[\w-]*|[a-z]\b))?(?: +stn +[a-z0-9]\b)?/gi, '')
			.replace(/\b([a-z]\d[a-z]) *(\d[a-z]\d)\b/gi, (match, first, last) => (first + ' ' + last).toUpperCase())
			.split(',')
			.map((part) => part.trim().replace(/\s+/g, ' '))
			.filter(Boolean)
			.join(', ');
	},

	/**
	 * Share a serial queue and a bounded, in-memory cache across Maps tabs.
	 * Check generation again after waiting so obsolete jobs never send addresses.
	 */
	geocoder: {
		queue: Promise.resolve(),
		cache: new Map(),
		nextRequest: 0
	},

	search: function(query, generation)
	{
		const geocoder = this.geocoder;
		const job = geocoder.queue.then(async () => {
			if (generation !== this.generation) {
				return;
			}
			const key = query.toLowerCase();
			const cached = geocoder.cache.get(key);
			if (cached && cached.expires > Date.now()) {
				return cached.coords;
			}
			if (cached) {
				geocoder.cache.delete(key);
			}

			// Public Nominatim allows at most one request per second.
			const delay = geocoder.nextRequest - Date.now();
			if (delay > 0) {
				await new Promise((resolve) => setTimeout(resolve, delay));
			}
			if (generation !== this.generation) {
				return;
			}
			geocoder.nextRequest = Date.now() + 1000;
			const controller = new AbortController();
			// Bound the queue wait even if the provider ignores cancellation.
			let timeout;
			const deadline = new Promise((resolve, reject) => {
				timeout = setTimeout(() => {
					reject(new Error('Geocoding timed out'));
					controller.abort();
				}, 15000);
			});
			try {
				const results = await Promise.race([
					this.provider.search({ query, signal: controller.signal }),
					deadline
				]);
				const result = results[0];
				if (result && (!Number.isFinite(result.y) || Math.abs(result.y) > 90 ||
					!Number.isFinite(result.x) || Math.abs(result.x) > 180)) {
					throw new Error('Invalid geocoder coordinates');
				}
				const coords = result ? [result.y, result.x] : null;
				if (geocoder.cache.size >= 100) {
					geocoder.cache.delete(geocoder.cache.keys().next().value);
				}
				// Retry misses after five minutes on the next user lookup.
				geocoder.cache.set(key, { coords, expires: coords ? Infinity : Date.now() + 300000 });
				return coords;
			} finally {
				clearTimeout(timeout);
			}
		});
		// A failed request must not block subsequent searches.
		geocoder.queue = job.catch(Ext.emptyFn);
		return job;
	},

	update: function(record, contentReset)
	{
		if (!this.map) {
			return;
		}
		const contact = this.itemId === 'contact';
		const fields = contact ? ['home_address', 'business_address', 'other_address']
			: ['street_address', 'locality', 'state_or_province', 'postal_code', 'country'];
		const opened = record && record.isOpened();
		if (opened && !contentReset && record === this.currentRecord &&
			!fields.some((field) => record.isModifiedSinceLastUpdate(field))) {
			return;
		}

		this.currentRecord = opened ? record : null;
		this.generation = {};
		this.markers.clearLayers();
		this.map.stop().fitWorld({ animate: false });
		if (!opened) {
			return;
		}

		const addresses = fields.map((field) => record.get(field) || '');
		if (contact) {
			const titles = [_('Home Address'), _('Business Address'), _('Other Address')];
			addresses.forEach((address, index) => this.showOnMap(address, titles[index]));
		} else {
			this.showOnMap(addresses.filter(Boolean).join(', '), _('Address'));
		}
	},

	showOnMap: async function(address, title)
	{
		if (!address.trim()) {
			return;
		}
		const generation = this.generation;
		const query = this.normalizeAddress(address);
		let coords;
		try {
			coords = query && await this.search(query, generation);
		} catch (error) {
			if (generation === this.generation) {
				container.getNotifier().notify('error.maps', title, _('Could not retrieve map data. Check your connection and try again.'));
			}
			return;
		}
		if (generation !== this.generation) {
			return;
		}
		if (!coords) {
			container.getNotifier().notify('warning.maps', title, _('This address could not be located on the map.'));
			return;
		}

		L.marker(coords, { title }).bindPopup(title).addTo(this.markers);
		this.map.fitBounds(this.markers.getBounds(), { maxZoom: 16, padding: [24, 24], animate: false });
	},

	onDestroy: function()
	{
		this.generation = null;
		if (this.map) {
			this.map.remove();
			this.map = null;
		}
		Grommunio.plugins.maps.MapsTab.superclass.onDestroy.call(this);
	}
});

Ext.reg('maps.contactmapstab', Grommunio.plugins.maps.MapsTab);
