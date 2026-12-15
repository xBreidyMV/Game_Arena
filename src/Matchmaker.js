'use strict';

class Matchmaker {
  constructor({ rooms, createRoom, maxRooms, maxPlayers }) {
    this.rooms = rooms;
    this.createRoom = createRoom;
    this.maxRooms = maxRooms;
    this.maxPlayers = maxPlayers;
    this.nextId = 1;
  }

  assign() {
    const available = [...this.rooms.values()]
      .filter((room) => room.humanCount() > 0 && room.humanCount() < this.maxPlayers)
      .sort((a, b) => b.humanCount() - a.humanCount() || a.id.localeCompare(b.id));

    if (available.length) return available[0];
    if (this.rooms.size >= this.maxRooms) return null;

    let id;
    do {
      id = `match-${this.nextId++}`;
    } while (this.rooms.has(id));

    const room = this.createRoom(id);
    this.rooms.set(id, room);
    room.start();
    return room;
  }
}

module.exports = Matchmaker;
