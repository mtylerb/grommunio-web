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
		const map = L.map('map' + this.mapID).setView([48.23185800542299, 16.412903051527447], 13);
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
			this.clearMarkers();
			return;
		}
		switch (this.itemId)
		{
			case 'contact': {
				const fields = ['home_address', 'business_address', 'other_address'];
				if (contentReset || fields.some((field) => record.isModifiedSinceLastUpdate(field) ||
					record.isModifiedSinceLastUpdate(field + '_street') || record.isModifiedSinceLastUpdate(field + '_country'))) {
					this.clearMarkers();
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
					this.clearMarkers();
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
	 * Follow Admin Web's Canadian mailing-line rules on the street field only.
	 * Keep Webmail's formatted query unless a complete mailing line matches.
	 */
	mapQuery: function(address, street, locality, country)
	{
		const poBoxLine = /^\s*(?:P\.?\s*O\.?\s+Box|Post\s+Office\s+Box|Box|Case\s+postale|C\.?\s*P\.?)\s+#?\s*\d+[A-Z]?(?:\s+(?:Station|Stn\.?|Succursale|Succ\.?)\s+[\p{L}\p{N}][\p{L}\p{N} .'-]*)?\s*$/iu;
		const ruralMailLine = /^\s*(?:(?:R\.?\s*R\.?|Rural\s+Route)\s*#?\s*\d+[A-Z]?(?:[\s,]+(?:Site|Box|Comp(?:artment)?\.?)\s*#?\s*\d+[A-Z]?)*|Site\s*#?\s*\d+[A-Z]?(?:[\s,]+(?:Box|Comp(?:artment)?\.?)\s*#?\s*\d+[A-Z]?)*|Comp(?:artment)?\.?\s*#?\s*\d+[A-Z]?)\s*$/iu;
		const isMailingLine = (line) => poBoxLine.test(line) || ruralMailLine.test(line);
		const lines = typeof street === 'string' ? street.split(/\r?\n/) : [];
		if (!/^(?:Canada|CA|CAN)$/i.test(String(country || '').trim()) || !lines.some((line) => isMailingLine(line))) {
			return address;
		}
		const physicalStreet = lines.filter((line) => !isMailingLine(line)).map((line) => line.trim()).filter(Boolean).join(', ');
		return physicalStreet ? [physicalStreet, locality, 'Canada'].filter(Boolean).join(' ') : '';
	},

	clearMarkers: function()
	{
		this.markers.clearLayers();
		this.requestGroup = {};
	},

	showOnMap: async function(query, title)
	{
		if (!query) {
			return;
		}
		const group = this.requestGroup;
		let results;
                try {
                        results = await this.provider.search({ query });
                } catch (error) {
                        return;
                }
		if (!this.isDestroyed && group === this.requestGroup && results && results.length) {
			L.Icon.Default.imagePath = 'plugins/maps/resources/css/images/';
                        const coords = [Number(results[0].y), Number(results[0].x)];
                        if (!coords.every(Number.isFinite) ||
                                Math.abs(coords[0]) > 90 ||
                                Math.abs(coords[1]) > 180) {
                                return;
                        }
			L.marker(coords, { title }).addTo(this.markers).bindPopup(title);
			this.map.setView(coords, 6);
		}
	}

});

//registration
Ext.reg('maps.contactmapstab', Grommunio.plugins.maps.MapsTab);
