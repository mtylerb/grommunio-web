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
			case 'contact':
				if (contentReset || record.isModifiedSinceLastUpdate('home_address') || record.isModifiedSinceLastUpdate('business_address') || record.isModifiedSinceLastUpdate('other_address')) {
					this.resetMap();
					const titles = [_('Home Address'), _('Business Address'), _('Other Address')];
					['home_address', 'business_address', 'other_address'].forEach((field, index) => {
						const address = record.get(field);
						if (address && address.trim()) {
							this.showOnMap(this.contactQuery(address, record.get(field + '_country')), titles[index]);
						}
					});
				}
				break;
			case 'abuser':
				if (contentReset) {
					this.resetMap();
					var abContactAddress = record.get('street_address') + ' ' +
						record.get('state_or_province') + ' ' +
						record.get('locality')+' '+
						record.get('postal_code')+' '+
						record.get('country');
					if (!Ext.isEmpty(abContactAddress.trim()))
					{
						this.showOnMap(abContactAddress, _('Address'));
					}
				}
				break;
		}
	},

	/**
	 * Only normalize the query copy. A populated country field takes precedence
	 * over inference from the formatted contact address.
	 */
	contactQuery: function(address, country)
	{
		const parts = address.split(/[,\r\n]+/).map((part) => part.trim()).filter(Boolean);
		const formatted = parts.join(', ');
		const postal = /\b([ABCEGHJKLMNPRSTVXY]\d[ABCEGHJKLMNPRSTVWXYZ])\s*(\d[ABCEGHJKLMNPRSTVWXYZ]\d)$/i;
		const canadianProvince = /\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)[\s,]+$/i;
		const provinceAndPostal = postal.test(formatted) && canadianProvince.test(formatted.replace(postal, ''));
		const countryName = (country || '').trim();
		const canadian = countryName ? /^(Canada|CA|CAN)$/i.test(countryName)
			: /(?:^|, )Canada$/i.test(formatted) || provinceAndPostal;
		if (!canadian) {
			return address;
		}

		// Match complete mailing components only. Keep rural routes and civic units.
		const box = /^(?:P\.?\s*O\.?|Post Office)\s*Box\s*#?\s*\d+[A-Z]?(?:\s+STN\s+[A-Z0-9])?$/i;
		const remaining = parts.filter((part) => !box.test(part));
		if (remaining.length < parts.length && remaining.every((part) => /^Canada$/i.test(part))) {
			return '';
		}
		return remaining.map((part) => part.replace(/\s+/g, ' ')
			.replace(postal, (match, first, lastThree) => (first + ' ' + lastThree).toUpperCase())).join(', ');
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
