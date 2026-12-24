import { describe, expect, it } from 'vitest';
import { FileSystem, FsError, resolvePath, ROOT } from './fs';
import { md5 } from './md5';
import { basicToRegExp, globToRegExp, parseLine, ShellSyntaxError } from './parse';

const NOW = Date.UTC(2026, 11, 24, 20, 30, 0);

describe('building blocks', () => {
  it('hashes like md5 does', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe('57edf4a22be3c955ac49da2e2107b67a');
    expect(md5('mật khẩu')).toBe(md5('mật khẩu'));
  });

  it('parses quoting, pipes, lists and redirections', () => {
    const [first, second] = parseLine(`grep 'a b' "x y" | sort >> out.txt 2>/dev/null && echo done`);
    expect(first.commands).toHaveLength(2);
    expect(first.commands[0].words.map((word) => word.map((part) => part.text).join(''))).toEqual(['grep', 'a b', 'x y']);
    expect(first.commands[1].redirects.map((redirect) => [redirect.stream, redirect.append])).toEqual([
      ['out', true],
      ['err', false],
    ]);
    expect(second.join).toBe('&&');
    expect(() => parseLine(`echo 'open`)).toThrow(ShellSyntaxError);
    expect(() => parseLine('ls |')).toThrow(ShellSyntaxError);
  });

  it('translates globs and basic regular expressions', () => {
    expect(globToRegExp('*.log').test('access.log')).toBe(true);
    expect(globToRegExp('/srv/*').test('/srv/a/b')).toBe(false);
    expect(globToRegExp('/srv/*', true).test('/srv/a/b')).toBe(true);
    expect(basicToRegExp('[a-f]\\{3\\}').test('xabcx')).toBe(true);
    expect(basicToRegExp('a+b').test('a+b')).toBe(true);
  });

  it('applies Unix permissions, including the ones on the way to a file', () => {
    const fs = new FileSystem(NOW);
    fs.seed({ '/a/b/secret': { content: 'x', owner: 'ann', mode: 0o640, group: 'team' }, '/a/b': { dir: true, mode: 0o750, owner: 'ann', group: 'team' } });
    const ann = { name: 'ann', uid: 1, groups: ['ann'] };
    const bob = { name: 'bob', uid: 2, groups: ['bob', 'team'] };
    const eve = { name: 'eve', uid: 3, groups: ['eve'] };
    expect(fs.read('/a/b/secret', ann)).toBe('x');
    expect(fs.read('/a/b/secret', bob)).toBe('x');
    expect(() => fs.write('/a/b/secret', 'y', bob, NOW)).toThrow(FsError);
    expect(() => fs.read('/a/b/secret', eve)).toThrow('Permission denied');
    expect(() => fs.chmod('/a/b/secret', 0o777, bob)).toThrow('Operation not permitted');
    expect(fs.read('/a/b/secret', ROOT)).toBe('x');
    expect(resolvePath('/srv/shop', '../x/./y')).toBe('/srv/x/y');
  });
});
