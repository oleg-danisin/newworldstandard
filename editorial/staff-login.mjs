const aliasPattern = /^[a-z][a-z0-9._-]{0,63}$/;

export function loadStaffAliases(config) {
  if (!config) return new Map();
  try {
    const aliases = JSON.parse(config);
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) throw new Error('Expected an object');
    return new Map(Object.entries(aliases).map(([alias, address]) => {
      const name = alias.trim().toLowerCase();
      if (!aliasPattern.test(name) || typeof address !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(address.trim())) {
        throw new Error('Invalid username or address');
      }
      return [name, address.trim()];
    }));
  } catch {
    console.error('Editorial usernames are unavailable because the login alias configuration is invalid.');
    return new Map();
  }
}

export function staffAddress(identifier, aliases) {
  const value = identifier.trim();
  return value.includes('@') ? value : aliases.get(value.toLowerCase());
}
