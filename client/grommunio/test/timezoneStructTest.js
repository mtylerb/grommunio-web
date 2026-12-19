/*
 * SPDX-FileCopyrightText: Copyright 2020 - 2026 grommunio GmbH
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/*
 * Regression tests for Date.getTimezoneStruct().
 *
 * Run with: node --test client/grommunio/test/timezoneStructTest.js
 *
 * The host timezone is not consulted. Each case installs an offset function,
 * so fixed offsets, ordinary daylight time, abolition and introduction can be
 * exercised on any machine. This does not execute the PHP/MAPI recurrence
 * serializer; that path needs the Linux gromox stack.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const FIELDS = [
	'timezone', 'timezonedst',
	'dststartday', 'dststartweek', 'dststartmonth', 'dststarthour',
	'dstendday', 'dstendweek', 'dstendmonth', 'dstendhour',
];

function loadDate() {
	const context = vm.createContext({
		console,
		Ext: {
			apply: Object.assign,
			isDefined(value) {
				return value !== undefined;
			},
			isDate(value) {
				return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
			},
		},
	});
	context.global = context;
	context.Date = Date;
	Date.prototype.clone = function() {
		return new Date(this.getTime());
	};
	// Ext's ISO week, copied so getWeekOfMonth matches the client.
	Date.prototype.getWeekOfYear = function() {
		const ms1d = 864e5;
		const ms7d = 7 * ms1d;
		const dayNumber = Date.UTC(this.getFullYear(), this.getMonth(), this.getDate() + 3) / ms1d;
		const weekNumber = Math.floor(dayNumber / 7);
		const weekYear = new Date(weekNumber * ms7d).getUTCFullYear();

		return weekNumber - Math.floor(Date.UTC(weekYear, 0, 7) / ms7d) + 1;
	};
	Date.DAY = 'd';

	const source = fs.readFileSync(path.join(__dirname, '..', 'Date.js'), 'utf8');
	vm.runInContext(source, context, {filename: 'Date.js'});

	return context.Date;
}

const DateApi = loadDate();
const nativeOffset = Date.prototype.getTimezoneOffset;
let offsetOf = function() {
	return nativeOffset.call(this);
};

Date.prototype.getTimezoneOffset = function() {
	return offsetOf(this);
};

function useZone(fn) {
	offsetOf = fn;
}

function nthSunday(year, month, n) {
	const first = new Date(year, month, 1, 5, 0, 0, 0);
	const lead = first.getDay() === 0 ? 0 : 7 - first.getDay();

	return new Date(year, month, 1 + lead + ((n - 1) * 7), 5, 0, 0, 0);
}

function structWeek(date) {
	const week = date.getWeekOfMonth();

	return week === 4 ? 5 : week;
}

function localNoon(year, month, day) {
	return new Date(year, month, day, 12, 0, 0, 0);
}

function assertComplete(struct) {
	assert.notDeepEqual(struct, {});
	FIELDS.forEach(function(field) {
		assert.equal(typeof struct[field], 'number', field);
		assert.equal(Number.isNaN(struct[field]), false, field);
	});
}

function assertFixed(struct, offset) {
	assertComplete(struct);
	assert.equal(struct.timezone, offset);
	assert.equal(struct.timezonedst, 0);
	assert.equal(struct.dststartday, 0);
	assert.equal(struct.dststartweek, 0);
	assert.equal(struct.dststartmonth, 0);
	assert.equal(struct.dststarthour, 0);
	assert.equal(struct.dstendday, 0);
	assert.equal(struct.dstendweek, 0);
	assert.equal(struct.dstendmonth, 0);
	assert.equal(struct.dstendhour, 0);
}

function assertDaylight(struct, expected) {
	assertComplete(struct);
	assert.equal(struct.timezone, expected.timezone);
	assert.equal(struct.timezonedst, expected.timezonedst);
	assert.equal(struct.dststartday, 0);
	assert.equal(struct.dstendday, 0);
	assert.equal(struct.dststarthour, 2);
	assert.equal(struct.dstendhour, 3);
	assert.equal(struct.dststartmonth, expected.dststartmonth);
	assert.equal(struct.dstendmonth, expected.dstendmonth);
	assert.equal(struct.dststartweek, expected.dststartweek);
	assert.equal(struct.dstendweek, expected.dstendweek);
}

function northern(standard, daylight) {
	return function(date) {
		const year = date.getFullYear();
		const start = nthSunday(year, 2, 2);
		const end = nthSunday(year, 10, 1);

		return date >= start && date < end ? daylight : standard;
	};
}

function southern(standard, daylight) {
	return function(date) {
		const year = date.getFullYear();
		const end = nthSunday(year, 3, 1);
		const start = nthSunday(year, 9, 1);

		return date >= start || date < end ? daylight : standard;
	};
}

// Through 2025: northern daylight time. 2026: one spring-forward, then the
// daylight offset stays. 2027 onward: that offset is fixed. This is the
// shape of a zone that abolishes seasonal time by remaining on daylight time.
function abolishOntoDaylight(date) {
	const year = date.getFullYear();
	const standard = 420;
	const daylight = 360;

	if (year >= 2027) {
		return daylight;
	}
	if (year <= 2025) {
		return northern(standard, daylight)(date);
	}

	return date >= nthSunday(2026, 2, 2) ? daylight : standard;
}

// Through 2025: fixed standard offset. 2026: one spring-forward into daylight
// time and no return. 2027 onward: a normal southern daylight period.
function introduceSouthernDaylight(date) {
	const year = date.getFullYear();
	const standard = -600;
	const daylight = -660;

	if (year <= 2025) {
		return standard;
	}
	if (year === 2026) {
		return date >= nthSunday(2026, 9, 1) ? daylight : standard;
	}

	return southern(standard, daylight)(date);
}

function expectedNorthern(year, standard, daylight) {
	return {
		timezone: standard,
		timezonedst: daylight - standard,
		dststartmonth: 3,
		dstendmonth: 11,
		dststartweek: structWeek(nthSunday(year, 2, 2)),
		dstendweek: structWeek(nthSunday(year, 10, 1)),
	};
}

function expectedSouthern(year, standard, daylight) {
	return {
		timezone: standard,
		timezonedst: daylight - standard,
		dststartmonth: 10,
		dstendmonth: 4,
		dststartweek: structWeek(nthSunday(year, 9, 1)),
		dstendweek: structWeek(nthSunday(year, 3, 1)),
	};
}

test('fixed whole-hour offset has no daylight fields', function() {
	useZone(function() {
		return 360;
	});
	assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)), 360);
});

test('fixed fractional-hour offset is kept in minutes', function() {
	useZone(function() {
		return -345;
	});
	assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)), -345);
});

test('ordinary northern daylight time keeps the standard bias and the negative daylight delta', function() {
	useZone(northern(420, 360));
	assertDaylight(
		DateApi.getTimezoneStruct(localNoon(2026, 6, 1)),
		expectedNorthern(2026, 420, 360)
	);
});

test('ordinary southern daylight time starts after the later transition', function() {
	useZone(southern(-600, -660));
	assertDaylight(
		DateApi.getTimezoneStruct(localNoon(2026, 6, 1)),
		expectedSouthern(2026, -600, -660)
	);
});

test('fractional standard bias and a 30 minute daylight delta are not rounded', function() {
	useZone(northern(-330, -390));
	assertDaylight(
		DateApi.getTimezoneStruct(localNoon(2026, 6, 1)),
		expectedNorthern(2026, -330, -390)
	);

	useZone(southern(-630, -660));
	assertDaylight(
		DateApi.getTimezoneStruct(localNoon(2026, 6, 1)),
		expectedSouthern(2026, -630, -660)
	);
	assert.equal(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)).timezonedst, -30);
});

test('a week-4 transition is stored as the last week', function() {
	const start = firstSundayWithWeek(2026, 4);
	const end = firstSundayWithWeekAfter(2026, start, 1);
	assert.ok(start);
	assert.ok(end);

	useZone(function(date) {
		if (date.getFullYear() !== 2026) {
			return 120;
		}
		if (date >= end) {
			return 120;
		}
		if (date >= start) {
			return 60;
		}

		return 120;
	});

	assertDaylight(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)), {
		timezone: 120,
		timezonedst: -60,
		dststartmonth: start.getMonth() + 1,
		dstendmonth: end.getMonth() + 1,
		dststartweek: 5,
		dstendweek: structWeek(end),
	});
});

test('abolishing daylight time in a single-transition year stores the later fixed offset', function() {
	useZone(abolishOntoDaylight);

	const duringSeries = DateApi.getTimezoneStruct(localNoon(2026, 6, 1));
	const beforeTransition = DateApi.getTimezoneStruct(localNoon(2026, 0, 15));
	const followingYear = DateApi.getTimezoneStruct(localNoon(2027, 6, 1));

	assertFixed(duringSeries, 360);
	// January is still on the old standard offset, but the legacy struct is
	// applied to every later occurrence. The stable post-change offset is 360.
	assert.equal(abolishOntoDaylight(localNoon(2026, 0, 15)), 420);
	assertFixed(beforeTransition, 360);
	assertFixed(followingYear, 360);
	assert.deepEqual(duringSeries, followingYear);
});

test('a recurrence start in the last ordinary daylight year keeps that rule', function() {
	useZone(abolishOntoDaylight);

	const lastDaylightYear = DateApi.getTimezoneStruct(localNoon(2025, 6, 1));
	const abolitionYear = DateApi.getTimezoneStruct(localNoon(2026, 6, 1));

	assertDaylight(lastDaylightYear, expectedNorthern(2025, 420, 360));
	assertFixed(abolitionYear, 360);
	assert.notDeepEqual(lastDaylightYear, abolitionYear);
});

test('introducing daylight time stores the following year\'s recurring rule', function() {
	useZone(introduceSouthernDaylight);

	const before = DateApi.getTimezoneStruct(localNoon(2025, 6, 1));
	const introduction = DateApi.getTimezoneStruct(localNoon(2026, 6, 1));
	const established = DateApi.getTimezoneStruct(localNoon(2027, 6, 1));

	assertFixed(before, -600);
	assertDaylight(introduction, expectedSouthern(2027, -600, -660));
	assertDaylight(established, expectedSouthern(2027, -600, -660));
	assert.deepEqual(introduction, established);
	// July 2026 has not reached the only transition; a fixed reading of "now"
	// would have stored the standard offset with no daylight period.
	assert.equal(introduceSouthernDaylight(localNoon(2026, 6, 1)), -600);
	assert.notEqual(introduction.timezonedst, 0);
});

test('date-only recurrence start uses the UTC calendar year', function() {
	useZone(abolishOntoDaylight);

	const recurrenceStart = new Date(Date.UTC(2026, 0, 1));
	const dateOnly = {dateOnly: true};
	const struct = DateApi.getTimezoneStruct(recurrenceStart, dateOnly);
	const sameYear = DateApi.getTimezoneStruct(localNoon(2026, 6, 1));
	const previousYear = DateApi.getTimezoneStruct(new Date(Date.UTC(2025, 0, 1)), dateOnly);

	assert.equal(recurrenceStart.getUTCHours(), 0);
	assert.equal(DateApi.timezoneRuleYear(recurrenceStart, true), 2026);
	assertFixed(struct, 360);
	assert.deepEqual(struct, sameYear);
	assertDaylight(previousYear, expectedNorthern(2025, 420, 360));
	assert.notDeepEqual(struct, previousYear);
});

test('a timed instant at UTC midnight uses the local year', function() {
	useZone(abolishOntoDaylight);

	const atUtcMidnight = new Date(Date.UTC(2026, 0, 1));
	const localYear = atUtcMidnight.getFullYear();
	const timed = DateApi.getTimezoneStruct(atUtcMidnight);
	const timedExplicit = DateApi.getTimezoneStruct(atUtcMidnight, {dateOnly: false});
	const dateOnly = DateApi.getTimezoneStruct(atUtcMidnight, {dateOnly: true});
	const localRule = DateApi.getTimezoneStruct(localNoon(localYear, 6, 1));

	assert.equal(atUtcMidnight.getUTCHours(), 0);
	assert.equal(DateApi.timezoneRuleYear(atUtcMidnight, false), localYear);
	assert.equal(DateApi.timezoneRuleYear(atUtcMidnight), localYear);
	assert.deepEqual(timed, timedExplicit);
	assert.deepEqual(timed, localRule);
	assertFixed(dateOnly, 360);
	if (localYear !== 2026) {
		assert.notDeepEqual(timed, dateOnly);
		assertDaylight(timed, expectedNorthern(localYear, 420, 360));
	}
});

test('local and UTC year boundaries stay on the calendar the caller named', function() {
	useZone(abolishOntoDaylight);

	// Local 1 January 2026 00:30. East of UTC this instant is still 31 December 2025.
	const localNewYear = new Date(2026, 0, 1, 0, 30, 0, 0);
	// Local 31 December 2025 23:30. West of UTC this instant is already 1 January 2026.
	const localNewYearsEve = new Date(2025, 11, 31, 23, 30, 0, 0);

	assert.equal(DateApi.timezoneRuleYear(localNewYear, false), 2026);
	assert.equal(DateApi.timezoneRuleYear(localNewYear, true), localNewYear.getUTCFullYear());
	assert.equal(DateApi.timezoneRuleYear(localNewYearsEve, false), 2025);
	assert.equal(DateApi.timezoneRuleYear(localNewYearsEve, true), localNewYearsEve.getUTCFullYear());

	assert.deepEqual(
		DateApi.getTimezoneStruct(localNewYear, {dateOnly: false}),
		DateApi.getTimezoneStruct(localNoon(2026, 6, 1))
	);
	assert.deepEqual(
		DateApi.getTimezoneStruct(localNewYearsEve, {dateOnly: false}),
		DateApi.getTimezoneStruct(localNoon(2025, 6, 1))
	);
	assert.deepEqual(
		DateApi.getTimezoneStruct(localNewYear, {dateOnly: true}),
		DateApi.getTimezoneStruct(localNoon(localNewYear.getUTCFullYear(), 6, 1))
	);
	assert.deepEqual(
		DateApi.getTimezoneStruct(localNewYearsEve, {dateOnly: true}),
		DateApi.getTimezoneStruct(localNoon(localNewYearsEve.getUTCFullYear(), 6, 1))
	);
});

test('a complete series rule is kept and an incomplete one is repaired', function() {
	useZone(abolishOntoDaylight);

	const stored = {
		timezone: 420,
		timezonedst: -60,
		dststartday: 0,
		dststartweek: 2,
		dststartmonth: 3,
		dststarthour: 2,
		dstendday: 0,
		dstendweek: 1,
		dstendmonth: 11,
		dstendhour: 3,
	};
	const historicalStart = new Date(Date.UTC(2018, 0, 1));
	const abolitionStart = new Date(Date.UTC(2026, 0, 1));

	assert.equal(DateApi.isCompleteTimezoneStruct(stored), true);
	assert.deepEqual(DateApi.timezoneStructForSeries(stored, historicalStart, {dateOnly: true}), stored);
	assert.equal(DateApi.isCompleteTimezoneStruct({}), false);
	assert.equal(DateApi.isCompleteTimezoneStruct(null), false);
	// Repair follows the year the caller named. A 2018 date-only start still
	// has ordinary daylight time; it must not be rewritten as the 2026 fixed offset.
	assertDaylight(
		DateApi.timezoneStructForSeries({}, historicalStart, {dateOnly: true}),
		expectedNorthern(2018, 420, 360)
	);
	assertFixed(DateApi.timezoneStructForSeries({}, abolitionStart, {dateOnly: true}), 360);
	assertFixed(DateApi.timezoneStructForSeries({timezone: 360}, localNoon(2026, 6, 1), {dateOnly: false}), 360);
	assert.deepEqual(
		DateApi.timezoneStructForSeries({}, abolitionStart, {dateOnly: false}),
		DateApi.getTimezoneStruct(abolitionStart, {dateOnly: false})
	);

	const fixed = DateApi.getTimezoneStruct(localNoon(2027, 6, 1));
	assert.equal(DateApi.isCompleteTimezoneStruct(fixed), true);
	assert.deepEqual(DateApi.timezoneStructForSeries(fixed, localNoon(2025, 6, 1)), fixed);
});

test('an omitted reference date uses the current year and still returns a struct', function() {
	useZone(abolishOntoDaylight);

	const now = new Date();
	const implicit = DateApi.getTimezoneStruct();
	const explicit = DateApi.getTimezoneStruct(localNoon(now.getFullYear(), now.getMonth(), now.getDate()));

	assert.deepEqual(implicit, explicit);
	assertComplete(implicit);
	if (now.getFullYear() === 2026) {
		assertFixed(implicit, 360);
	}
});

test('consecutive single-transition years fall back to the reference offset', function() {
	useZone(function(date) {
		const change = nthSunday(date.getFullYear(), 6, 1);

		return date >= change ? 60 : 0;
	});

	assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 6, 15)), 60);
	assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 0, 15)), 0);
});

test('absent timezone fields stay repairable and an explicit UTC series is kept', function() {
	const absent = {};
	const utc = {};

	FIELDS.forEach(function(name) {
		absent[name] = null;
		utc[name] = 0;
	});

	// Ext.data.Types.INT.convert. useNull is set on the appointment fields so an
	// omitted value stays null. The historical default turned that omission into 0.
	function extInt(value, useNull) {
		return value !== undefined && value !== null && value !== ''
			? parseInt(String(value).replace(/,/g, ''), 10)
			: (useNull ? null : 0);
	}

	assert.equal(extInt(undefined, false), 0);
	assert.equal(extInt(undefined, true), null);
	assert.equal(extInt(0, true), 0);
	assert.equal(extInt(null, true), null);

	const record = fs.readFileSync(path.join(__dirname, '..', 'calendar', 'AppointmentRecord.js'), 'utf8');
	[
		"name: 'timezone'",
		"name: 'timezone_timezonedst'",
		"name: 'timezone_dstendmonth'",
		"name: 'timezone_dstendweek'",
		"name: 'timezone_dstendday'",
		"name: 'timezone_dstendhour'",
		"name: 'timezone_dststartmonth'",
		"name: 'timezone_dststartweek'",
		"name: 'timezone_dststartday'",
		"name: 'timezone_dststarthour'"
	].forEach(function(field) {
		const line = record.split('\n').find(function(entry) {
			return entry.indexOf(field) !== -1;
		});

		assert.equal(line.indexOf('useNull: true') !== -1, true, field);
		assert.equal(line.indexOf('defaultValue: null') !== -1, true, field);
	});

	assert.equal(DateApi.isCompleteTimezoneStruct(utc), true);
	assert.equal(DateApi.isCompleteTimezoneStruct(absent), false);
	const dateOnlyStart = new Date(Date.UTC(2026, 0, 1));

	assert.equal(
		DateApi.timezoneStructForSeries(utc, dateOnlyStart, {dateOnly: true}),
		utc
	);

	useZone(abolishOntoDaylight);
	const repaired = DateApi.timezoneStructForSeries(absent, dateOnlyStart, {dateOnly: true});

	assertFixed(repaired, 360);
	assert.notDeepEqual(repaired, utc);

	if (ianaDatabase().supported('America/Edmonton')) {
		useIana('America/Edmonton');
		const edmonton = DateApi.timezoneStructForSeries(absent, dateOnlyStart, {dateOnly: true});

		assert.equal(DateApi.isCompleteTimezoneStruct(edmonton), true);
		assert.notDeepEqual(edmonton, utc);
		assert.notEqual(edmonton.timezone, 0);
		assert.equal(
			DateApi.timezoneStructForSeries(utc, dateOnlyStart, {dateOnly: true}),
			utc
		);
	}
});

test('IANA zones from the host timezone database', function() {
	const database = ianaDatabase();

	assert.equal(database.supported('America/New_York'), true, 'ICU timezone data is required');
	useIana('America/New_York');
	assert.equal(new Date(2024, 0, 15, 12).getTimezoneOffset(), 300);
	assert.equal(new Date(2024, 6, 1, 12).getTimezoneOffset(), 240);
	assertDaylight(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), expectedNorthern(2024, 300, 240));

	useIana('Australia/Sydney');
	assert.equal(new Date(2024, 0, 15, 12).getTimezoneOffset(), -660);
	assert.equal(new Date(2024, 6, 1, 12).getTimezoneOffset(), -600);
	assertDaylight(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), expectedSouthern(2024, -600, -660));

	useIana('Pacific/Honolulu');
	assertFixed(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), 600);

	useIana('Asia/Kolkata');
	assert.equal(new Date(2024, 6, 1, 12).getTimezoneOffset(), -330);
	assertFixed(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), -330);

	useIana('Asia/Kathmandu');
	assert.equal(new Date(2024, 6, 1, 12).getTimezoneOffset(), -345);
	assertFixed(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), -345);

	if (database.supported('Australia/Lord_Howe')) {
		useIana('Australia/Lord_Howe');
		assertDaylight(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), expectedSouthern(2024, -630, -660));
		assert.equal(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)).timezonedst, -30);
	}

	if (database.supported('America/Edmonton')) {
		useIana('America/Edmonton');
		assertDaylight(DateApi.getTimezoneStruct(localNoon(2024, 6, 1)), expectedNorthern(2024, 420, 360));
		[2025, 2026, 2027].forEach(function(year) {
			const struct = DateApi.getTimezoneStruct(localNoon(year, 6, 1));
			assertComplete(struct);
			assert.notDeepEqual(struct, {});
		});
		// A single transition in 2026, with 2027 fixed, is the abolition shape.
		// Databases that still model two transitions keep an ordinary daylight rule.
		const january2026 = new Date(2026, 0, 15, 12).getTimezoneOffset();
		const july2026 = new Date(2026, 6, 1, 12).getTimezoneOffset();
		const january2027 = new Date(2027, 0, 15, 12).getTimezoneOffset();
		const july2027 = new Date(2027, 6, 1, 12).getTimezoneOffset();
		if (january2026 !== july2026 && january2027 === july2027) {
			assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)), january2027);
			assertFixed(DateApi.getTimezoneStruct(localNoon(2026, 0, 15)), january2027);
		} else if (january2026 !== july2026 && january2027 !== july2027) {
			assert.notEqual(DateApi.getTimezoneStruct(localNoon(2026, 6, 1)).timezonedst, 0);
		}
	}
});

function firstSundayWithWeek(year, week) {
	for (let month = 0; month < 12; month++) {
		for (let day = 1; day <= 31; day++) {
			const date = new Date(year, month, day, 5, 0, 0, 0);
			if (date.getMonth() === month && date.getDay() === 0 && date.getWeekOfMonth() === week) {
				return date;
			}
		}
	}

	return null;
}

function firstSundayWithWeekAfter(year, after, week) {
	for (let month = after.getMonth() + 1; month < 12; month++) {
		for (let day = 1; day <= 31; day++) {
			const date = new Date(year, month, day, 5, 0, 0, 0);
			if (date.getMonth() === month && date.getDay() === 0 && date.getWeekOfMonth() === week) {
				return date;
			}
		}
	}

	return null;
}

function ianaDatabase() {
	return {
		supported(timeZone) {
			try {
				new Intl.DateTimeFormat('en-US', {timeZone: timeZone});
				return true;
			} catch (error) {
				return false;
			}
		},
	};
}

// Scanner samples are host-local wall times. Interpret those fields in the
// requested IANA zone instead of reading the host offset.
function zoneWallOffset(timeZone, date) {
	const want = {
		year: date.getFullYear(),
		month: date.getMonth(),
		day: date.getDate(),
		hour: date.getHours(),
		minute: date.getMinutes(),
		second: date.getSeconds(),
	};
	const target = Date.UTC(want.year, want.month, want.day, want.hour, want.minute, want.second);
	const format = new Intl.DateTimeFormat('en-US', {
		timeZone: timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
	});
	let utc = target;

	for (let attempt = 0; attempt < 4; attempt++) {
		const parts = {};
		format.formatToParts(new Date(utc)).forEach(function(part) {
			if (part.type !== 'literal') {
				parts[part.type] = part.value;
			}
		});
		let hour = Number(parts.hour);
		if (hour === 24) {
			hour = 0;
		}
		const got = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
		if (got === target) {
			return -Math.round((target - utc) / 60000);
		}
		utc += target - got;
	}

	return -Math.round((target - utc) / 60000);
}

function useIana(timeZone) {
	useZone(function(date) {
		return zoneWallOffset(timeZone, date);
	});
}
