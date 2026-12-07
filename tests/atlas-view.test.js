import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraCoordinate, cityExtent, globeView, insetCoordinate, insetPosition, shortestYaw } from '../public/atlas-view.js';

test('globe and minimap preserve longitude and latitude across the date line', () => {
  for (const coord of [[-90, 42], [29, 41], [179, -15], [-179, 62]]) {
    const position = insetPosition(coord, 180, 90);
    const inverse = insetCoordinate(position, 180, 90);
    assert.ok(Math.abs(inverse[0] - coord[0]) < 1e-9);
    assert.ok(Math.abs(inverse[1] - coord[1]) < 1e-9);
    const globe = cameraCoordinate(globeView(coord));
    assert.ok(Math.abs(globe[0] - coord[0]) < 1e-9);
    assert.ok(Math.abs(globe[1] - coord[1]) < 1e-9);
  }
});

test('full globe rotation takes the shorter way and city extents cross the date line', () => {
  const nearEast = globeView([179, 0]).yaw;
  const nearWest = globeView([-179, 0]).yaw;
  assert.ok(Math.abs(shortestYaw(nearEast, nearWest) - nearEast) < 0.04);
  const extent = cityExtent([179, 40], [[-179, 41], [178, 39]]);
  assert.ok(extent.east - extent.west < 6);
  assert.ok(extent.south < 39 && extent.north > 41);
});

test('a city without lead coordinates still has a finite viewport', () => {
  const extent = cityExtent([29, 41], []);
  assert.ok(extent.east > extent.west && extent.north > extent.south);
});
