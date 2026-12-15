'use strict';

const assert = require('node:assert/strict');
const Room = require('../src/Room');

const io = {
  to() {
    return { emit() {}, volatile: { emit() {} } };
  },
};

const socketRed = {
  joined: null,
  join(channel) { this.joined = channel; },
  emit() {},
};
const socketBlue = {
  joined: null,
  join(channel) { this.joined = channel; },
  emit() {},
};

const room = new Room('config-test', io, {
  botFill: 0,
  killLimit: 25,
  maxPlayers: 8,
});

const red = room.addHuman(socketRed, 'Rojo', '#ff5d5d', 'red', 'session-red');
const blue = room.addHuman(socketBlue, 'Azul', '#4dd0e1', 'blue', 'session-blue');

assert.equal(room.maxPlayers, 8);
assert.equal(room.killLimit, 25);
assert.equal(room.humanCount(), 2);
assert.equal(red.team, 'red');
assert.equal(blue.team, 'blue');
assert.equal(room.publicConfig().maxPlayers, 8);

const owner = { team: 'red' };
assert.equal(owner.team === 'red' && owner.team === blue.team, false);

console.log('Room configuration tests passed');
