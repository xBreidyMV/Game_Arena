'use strict';

const assert = require('node:assert/strict');
const Matchmaker = require('../src/Matchmaker');

function fakeRoom(id, humans) {
  return {
    id,
    humanCount: () => humans,
    start: () => {},
  };
}

const rooms = new Map([
  ['arena', fakeRoom('arena', 2)],
  ['match-1', fakeRoom('match-1', 5)],
  ['full', fakeRoom('full', 16)],
]);

const matchmaker = new Matchmaker({
  rooms,
  createRoom: (id) => fakeRoom(id, 0),
  maxRooms: 50,
  maxPlayers: 16,
});

assert.equal(matchmaker.assign().id, 'match-1');

const busyRooms = new Map([
  ['full', fakeRoom('full', 16)],
]);
const busyMatchmaker = new Matchmaker({
  rooms: busyRooms,
  createRoom: (id) => fakeRoom(id, 0),
  maxRooms: 50,
  maxPlayers: 16,
});

const created = busyMatchmaker.assign();
assert.equal(created.id, 'match-1');
assert.equal(busyRooms.get('match-1'), created);

const roomLimit = new Matchmaker({
  rooms: new Map([
    ['one', fakeRoom('one', 16)],
  ]),
  createRoom: (id) => fakeRoom(id, 0),
  maxRooms: 1,
  maxPlayers: 16,
});
assert.equal(roomLimit.assign(), null);

console.log('Matchmaker tests passed');
