/*
 * Regression coverage for Date.getTimezoneStruct() against the actual
 * runtime bundles extracted from the official or patched Debian package.
 *
 *   BUNDLE_DEBUG=/path/grommunio-debug.js \
 *   BUNDLE_MIN=/path/grommunio.js \
 *   node --test tests/timezoneStructRuntimeTest.js
 *
 * The host timezone is not consulted for the synthetic cases. Each of those
 * cases installs an offset function. Real-zone cases run in child processes.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const test = require('node:test');
const vm = require('node:vm');

const FIELDS = [
	'timezone', 'timezonedst',
	'dststartday', 'dststartweek', 'dststartmonth', 'dststarthour',
	'dstendday', 'dstendweek', 'dstendmonth', 'dstendhour',
];

const BUNDLES = [
	{name: 'debug', env: 'BUNDLE_DEBUG', fallback: process.env.BUNDLE_DEBUG},
	{name: 'minified', env: 'BUNDLE_MIN', fallback: process.env.BUNDLE_MIN},
];

function skipQuoted(source, index) {
	const quote = source[index];
	index += 1;
	while (index < source.length) {
		const ch = source[index];
		if (ch === '\\') {
			index += 2;
			continue;
		}
		if (ch === quote) {
			return index + 1;
		}
		index += 1;
	}
	throw new Error('unterminated string while extracting runtime Date implementation');
}

function extractCall(source, marker) {
	const start = source.indexOf(marker);
	if (start < 0) {
		throw new Error('missing runtime marker: ' + marker);
	}
	if (source.indexOf(marker, start + marker.length) !== -1) {
		throw new Error('ambiguous runtime marker: ' + marker);
	}
	let index = source.indexOf('(', start);
	let depth = 0;
	while (index < source.length) {
		const ch = source[index];
		if (ch === '"' || ch === "'" || ch === '`') {
			index = skipQuoted(source, index);
			continue;
		}
		if (ch === '/' && source[index + 1] === '/') {
			index = source.indexOf('\n', index);
			if (index < 0) {
				break;
			}
			continue;
		}
		if (ch === '/' && source[index + 1] === '*') {
			index = source.indexOf('*/', index + 2);
			if (index < 0) {
				throw new Error('unterminated comment while extracting ' + marker);
			}
			index += 2;
			continue;
		}
		if (ch === '(') {
			depth += 1;
		} else if (ch === ')') {
			depth -= 1;
			if (depth === 0) {
				return source.slice(start, index + 1);
			}
		}
		index += 1;
	}
	throw new Error('unterminated call while extracting ' + marker);
}

function loadRuntime(bundlePath) {
	const source = fs.readFileSync(bundlePath, 'utf8');
	const context = vm.createContext({
		console,
		Ext: {
			apply(object, config) {
				return Object.assign(object, config);
			},
			isDefined(value) {
				return value !== undefined;
			},
			isEmpty(value) {
				return value === undefined || value === null || value === '';
			},
		},
	});
	context.global = context;
	context.Date = Date;
	// Ext JS supplies Date.clone() and ISO week numbering. The official web
	// bundles call both from Date.add() and Date.getWeekOfMonth().
	Date.prototype.clone = function() {
		return new Date(this.getTime());
	};
	Date.MILLI = 'ms';
	Date.SECOND = 's';
	Date.MINUTE = 'mi';
	Date.HOUR = 'h';
	Date.DAY = 'd';
	Date.MONTH = 'mo';
	Date.YEAR = 'y';
	Date.prototype.getWeekOfYear = function() {
		const ms1d = 864e5;
		const ms7d = 7 * ms1d;
		const dayNumber = Date.UTC(this.getFullYear(), this.getMonth(), this.getDate() + 3) / ms1d;
		const weekNumber = Math.floor(dayNumber / 7);
		const weekYear = new Date(weekNumber * ms7d).getUTCFullYear();

		return weekNumber - Math.floor(Date.UTC(weekYear, 0, 7) / ms7d) + 1;
	};

	vm.runInContext(extractCall(source, 'Ext.apply(Date.prototype'), context, {
		filename: bundlePath + '#Date.prototype',
	});
	vm.runInContext(extractCall(source, 'Ext.apply(Date,'), context, {
		filename: bundlePath + '#Date',
	});
	if (typeof context.Date.getTimezoneStruct !== 'function') {
		throw new Error(bundlePath + ' did not define Date.getTimezoneStruct');
	}

	return context.Date;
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

function oneTransition(before, after) {
	const change = nthSunday(new Date().getFullYear(), 5, 2);

	return function(date) {
		return date < change ? before : after;
	};
}

function alberta2026Model(date) {
	const year = date.getFullYear();
	const start = nthSunday(year, 2, 2);

	return date >= start ? 360 : 420;
}

function scanTransitions() {
	const testDate = new Date();
	testDate.setMonth(0);
	testDate.setDate(1);
	testDate.setMinutes(0);
	testDate.setSeconds(0);
	testDate.setMilliseconds(0);
	let cursor = testDate.getNextWeekDay(0);
	cursor.setHours(5);
	let last = cursor.getTimezoneOffset();
	let count = 0;
	for (let weekNr = 0; weekNr < 52; weekNr++) {
		if (cursor.getTimezoneOffset() !== last) {
			count += 1;
			if (count === 2) {
				break;
			}
			last = cursor.getTimezoneOffset();
		}
		cursor = cursor.add(Date.DAY, 7);
	}

	return count;
}

function bundlePath(entry) {
	const value = process.env[entry.env];
	if (!value) {
		throw new Error(entry.env + ' must point at the runtime bundle under test');
	}

	return path.resolve(value);
}

if (process.env.RUNTIME_ZONE_PROBE) {
	const DateApi = loadRuntime(process.env.RUNTIME_BUNDLE);
	const struct = DateApi.getTimezoneStruct();
	process.stdout.write(JSON.stringify({
		offset: (new Date()).getTimezoneOffset(),
		transitions: scanTransitions(),
		struct,
		zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		now: String(new Date()),
	}));
	process.exit(0);
}

BUNDLES.forEach(function(entry) {
	function withRuntime(fn) {
		const DateApi = loadRuntime(bundlePath(entry));
		const nativeOffset = Date.prototype.getTimezoneOffset;
		let offsetOf = function() {
			return nativeOffset.call(this);
		};

		Date.prototype.getTimezoneOffset = function() {
			return offsetOf(this);
		};

		try {
			fn(DateApi, function(zoneFn) {
				offsetOf = zoneFn;
			});
		} finally {
			Date.prototype.getTimezoneOffset = nativeOffset;
		}
	}

	test(entry.name + ': fixed whole-hour offset has no daylight fields', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(function() {
				return 360;
			});
			assertFixed(DateApi.getTimezoneStruct(), 360);
		});
	});

	test(entry.name + ': fixed fractional-hour offset is kept in minutes', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(function() {
				return -345;
			});
			assertFixed(DateApi.getTimezoneStruct(), -345);
		});
	});

	test(entry.name + ': ordinary northern daylight time keeps the standard bias and the negative daylight delta', function() {
		withRuntime(function(DateApi, useZone) {
			const year = new Date().getFullYear();
			const standard = 300;
			const daylight = 240;

			useZone(northern(standard, daylight));
			assertDaylight(DateApi.getTimezoneStruct(), {
				timezone: standard,
				timezonedst: daylight - standard,
				dststartmonth: 3,
				dstendmonth: 11,
				dststartweek: structWeek(nthSunday(year, 2, 2)),
				dstendweek: structWeek(nthSunday(year, 10, 1)),
			});
		});
	});

	test(entry.name + ': ordinary southern daylight time starts after the later transition', function() {
		withRuntime(function(DateApi, useZone) {
			const year = new Date().getFullYear();
			const standard = -600;
			const daylight = -660;

			useZone(southern(standard, daylight));
			assertDaylight(DateApi.getTimezoneStruct(), {
				timezone: standard,
				timezonedst: daylight - standard,
				dststartmonth: 10,
				dstendmonth: 4,
				dststartweek: structWeek(nthSunday(year, 9, 1)),
				dstendweek: structWeek(nthSunday(year, 3, 1)),
			});
		});
	});

	test(entry.name + ': a year with one offset increase returns the current offset and no daylight period', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(oneTransition(300, 360));
			assertFixed(DateApi.getTimezoneStruct(), (new Date()).getTimezoneOffset());
		});
	});

	test(entry.name + ': a year with one offset decrease returns the current offset and no daylight period', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(oneTransition(360, 300));
			assertFixed(DateApi.getTimezoneStruct(), (new Date()).getTimezoneOffset());
		});
	});

	test(entry.name + ': a single fractional-hour transition is kept in minutes', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(oneTransition(-345, -285));
			assertFixed(DateApi.getTimezoneStruct(), (new Date()).getTimezoneOffset());
		});
	});

	test(entry.name + ': Alberta 2026 model with one March offset change returns the current offset', function() {
		withRuntime(function(DateApi, useZone) {
			useZone(alberta2026Model);
			assertFixed(DateApi.getTimezoneStruct(), (new Date()).getTimezoneOffset());
		});
	});
});

function probeZone(bundle, zone) {
	const result = spawnSync(process.execPath, [__filename], {
		env: Object.assign({}, process.env, {
			TZ: zone,
			RUNTIME_ZONE_PROBE: '1',
			RUNTIME_BUNDLE: bundle,
		}),
		encoding: 'utf8',
	});
	assert.equal(result.status, 0, result.stderr || result.stdout);
	return JSON.parse(result.stdout);
}

const REAL_ZONES = [
	{zone: 'America/Edmonton', expectTransitions: null, label: 'Alberta current tzdata year'},
	{zone: 'America/Phoenix', expectTransitions: 0, label: 'permanent standard time'},
	{zone: 'America/Regina', expectTransitions: 0, label: 'permanent standard time'},
	{zone: 'America/New_York', expectTransitions: 2, label: 'ordinary two-transition DST'},
	{zone: 'Europe/Berlin', expectTransitions: 2, label: 'ordinary two-transition DST'},
	{zone: 'UTC', expectTransitions: 0, label: 'unaffected fixed zone'},
	{zone: 'Asia/Kolkata', expectTransitions: 0, label: 'unaffected fractional-hour zone'},
];

BUNDLES.forEach(function(entry) {
	REAL_ZONES.forEach(function(item) {
		test(entry.name + ': ' + item.label + ' (' + item.zone + ')', function() {
			const probe = probeZone(bundlePath(entry), item.zone);
			if (item.zone === 'Asia/Kolkata') {
				assert.ok(probe.zone === 'Asia/Kolkata' || probe.zone === 'Asia/Calcutta');
			} else {
				assert.equal(probe.zone, item.zone);
			}
			if (item.expectTransitions !== null) {
				assert.equal(probe.transitions, item.expectTransitions);
			}
			if (item.zone === 'America/Edmonton') {
				assert.ok(probe.transitions === 1 || probe.transitions === 2, 'Alberta scan found ' + probe.transitions + ' transitions');
			}
			if (probe.transitions === 2) {
				assertComplete(probe.struct);
				assert.notEqual(probe.struct.timezonedst, 0);
			} else {
				assertFixed(probe.struct, probe.offset);
			}
		});
	});
});
