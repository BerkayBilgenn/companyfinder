const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SLOTS = [
  [-2.65, .52, .2], [2.3, 1.42, -.28], [2.55, -.96, .34], [-.65, 2.44, -.5],
];

const PORTRAIT_SLOTS = [
  [-.27, 2.02, .22], [.75, -.02, -.33], [-.6, -1.87, .27], [.6, -3.67, -.37],
];

function sorted(items) {
  return items.slice().sort((a, b) => (b.count ?? b.score ?? 0) - (a.count ?? a.score ?? 0) || a.id.localeCompare(b.id));
}

function sectorPosition(index, count, portrait) {
  if (count === 1) return [portrait ? 0 : -.5, .63, .12];
  if (count <= SLOTS.length) return (portrait ? PORTRAIT_SLOTS : SLOTS)[index].slice();
  const columns = portrait ? 2 : Math.ceil(Math.sqrt(count * 1.45));
  const rows = Math.ceil(count / columns);
  const column = index % columns;
  const row = Math.floor(index / columns);
  const occupied = Math.min(columns, count - row * columns);
  return [(column - (occupied - 1) / 2) * (portrait ? 2.43 : 3.1), ((rows - 1) / 2 - row) * 2.65 + .5, (column % 3 - 1) * .42];
}

function placeCompanies(companies, points, anchor, spread) {
  companies.forEach((node, index) => {
    const angle = index * GOLDEN_ANGLE + .72;
    const radial = spread * (.27 + .73 * Math.sqrt((index + 1) / companies.length));
    points.set(node.id, [
      anchor[0] + Math.cos(angle) * radial,
      anchor[1] + Math.sin(angle) * radial * .86,
      anchor[2] + Math.sin(angle * .64 + index * .28) * radial * .45,
    ]);
  });
}

export function graphVolume(points) {
  if (!points.length) return { center: [0, 0, 0], extent: [1, 1, 1] };
  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    point.forEach((value, axis) => {
      minimum[axis] = Math.min(minimum[axis], value);
      maximum[axis] = Math.max(maximum[axis], value);
    });
  }
  return {
    center: minimum.map((value, axis) => (value + maximum[axis]) / 2),
    extent: minimum.map((value, axis) => (maximum[axis] - value) / 2),
  };
}

export function networkLayout(nodes, links, { portrait = false } = {}) {
  const sectors = sorted(nodes.filter((node) => node.type === 'sector'));
  const cities = sorted(nodes.filter((node) => node.type === 'city'));
  const companies = sorted(nodes.filter((node) => node.type === 'lead'));
  const parents = new Map(links.filter((link) => link.type === 'sector').map((link) => [link.source, link.target]));
  const points = new Map();
  const groups = [];
  const companyGroups = new Map(sectors.map((sector) => [sector.id, []]));
  const unassigned = [];
  for (const company of companies) {
    const group = companyGroups.get(parents.get(company.id));
    (group || unassigned).push(company);
  }

  sectors.forEach((sector, index) => {
    const location = sectorPosition(index, sectors.length, portrait);
    const members = companyGroups.get(sector.id);
    const spread = Math.min(sectors.length > 4 ? 1.28 : portrait ? 1.68 : 2.02, .63 + Math.sqrt(members.length) * .255);
    points.set(sector.id, location);
    groups.push({ id: sector.id, location, spread });
    placeCompanies(members, points, location, spread);
  });

  const sectorFloor = groups.length ? Math.min(...groups.map(({ location }) => location[1])) : 0;
  const cityFloor = Math.min(-2.04, sectorFloor - (portrait ? 1.17 : 1.4));
  cities.forEach((city, index) => {
    const columns = Math.min(cities.length, portrait ? 5 : 8);
    const spacing = Math.min(portrait ? 1.35 : 1.86, (portrait ? 3.6 : 6.5) / Math.max(1, columns - 1));
    const x = (index % columns - (columns - 1) / 2) * spacing;
    const y = cityFloor - Math.floor(index / columns) * .64 + (index % 2) * .24;
    points.set(city.id, [x, y, -1.25 - (index % 2) * .45]);
  });

  if (unassigned.length) {
    const origin = sectors.length > 3 ? [-.6, cityFloor + .88, .25] : [.05, -.18, .21];
    if (!sectors.length) origin[1] = .35;
    const spread = Math.min(2.2, .58 + Math.sqrt(unassigned.length) * .28);
    placeCompanies(unassigned, points, origin, spread);
  }

  return { points, groups, volume: graphVolume([...points.values()]) };
}
