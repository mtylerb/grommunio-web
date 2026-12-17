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
Grommunio.plugins.maps.MapsTab=Ext.extend(Ext.Panel, {

	/**
	 * The leaflet instance on which we can place the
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

		this.mapID = new Date().getUTCMilliseconds();

		Ext.apply(config, {
			id: 'map' + this.mapID,
			xtype   : 'container',
			// #TRANSLATORS: The map of earth
			title   : _('Map'),
			cls: 'map' + this.mapID,
			//proper body style for rendering maps
			listeners: {
				resize: this.resizeMap,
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
	onRender: function(...props)
	{
		Grommunio.plugins.maps.MapsTab.superclass.onRender.apply(this, arguments);
		this.map = this.createGmap();
		this.markers = L.featureGroup().addTo(this.map);
		this.provider = new GeoSearch.OpenStreetMapProvider();
	},

	/**
	 * Initiates leaflet, creating maps object
	 * @return {Object} map - leaflet map object.
	 * @private
	 */
	createGmap: function(coords)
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
	 * Load record into maps panel
	 *
	 * @param {Grommunio.core.data.IPMRecord} record The record to work with
	 * @param {Boolean} contentReset force the component to perform a full update of the data.
	 * @private
	 */
	update:function(record, contentReset)
	{
		if (!this.map) {
			return;
		}
		if (!record || !record.isOpened()) {
			this.resetMap();
			return;
		}
		switch (this.itemId)
		{
			case 'contact': {
				const fields = ['home_address', 'business_address', 'other_address'];
				if (contentReset || fields.some((field) => record.isModifiedSinceLastUpdate(field) ||
					record.isModifiedSinceLastUpdate(field + '_street') || record.isModifiedSinceLastUpdate(field + '_country'))) {
					this.resetMap();
					const titles = [_('Home Address'), _('Business Address'), _('Other Address')];
					fields.forEach((field, index) => {
						const address = record.get(field);
						if (address && address.trim()) {
							const locality = ['_city', '_state', '_postal_code'].map((suffix) => record.get(field + suffix)).filter(Boolean).join(' ');
							this.showOnMap(this.mapQuery(address, record.get(field + '_street'), locality, record.get(field + '_country')), titles[index]);
						}
					});
				}
				break;
			}
			case 'abuser':
				if (contentReset) {
					this.resetMap();
					const street = record.get('street_address');
					const country = record.get('country');
					const locality = ['state_or_province', 'locality', 'postal_code'].map((field) => record.get(field)).join(' ');
					const address = [street, locality, country].join(' ');
					if (address.trim()) {
						this.showOnMap(this.mapQuery(address, street, locality.trim(), country), _('Address'));
					}
				}
				break;
		}
	},

	/**
	 * Follow Admin Web's Canadian PO Box rule on the street field only.
	 * Keep Webmail's formatted query unless a complete mailing line matches.
	 */
	mapQuery: function(address, street, locality, country)
	{
		const poBoxLine = /^\s*(?:P\.?\s*O\.?\s+Box|Post\s+Office\s+Box)\s+#?\s*\d+[A-Z]?\s*$/i;
		const lines = typeof street === 'string' ? street.split(/\r?\n/) : [];
		if (country !== 'Canada' || !lines.some((line) => poBoxLine.test(line))) {
			return address;
		}
		const physicalStreet = lines.filter((line) => !poBoxLine.test(line)).map((line) => line.trim()).filter(Boolean).join(', ');
		return physicalStreet ? [physicalStreet, locality, country].filter(Boolean).join(' ') : '';
	},

	resetMap: function()
	{
		this.markers.clearLayers();
		this.map.fitWorld({ animate: false });
		this.requestGroup = {};
	},

	showOnMap: async function(query, title)
	{
		const group = this.requestGroup;
		let results;
		try {
			results = query ? await this.provider.search({ query }) : [];
		} catch (error) {
			if (!this.isDestroyed && group === this.requestGroup) {
				container.getNotifier().notify('error.maps', title, _('Could not retrieve map data. Check your connection and try again.'));
			}
			return;
		}
		if (this.isDestroyed || group !== this.requestGroup) {
			return;
		}
		if (!results || !results.length) {
			container.getNotifier().notify('warning.maps', title, _('This address could not be located on the map.'));
			return;
		}
		L.marker([results[0].y, results[0].x], { title }).addTo(this.markers).bindPopup(title);
		this.map.fitBounds(this.markers.getBounds(), { maxZoom: 16, animate: false });
	}

});

//registration
Ext.reg('maps.contactmapstab', Grommunio.plugins.maps.MapsTab);
