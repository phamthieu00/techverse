import { describe, expect, it } from 'vitest';
import { FileSystem, FsError, resolvePath, ROOT } from './fs';
import { md5 } from './md5';
import { basicToRegExp, globToRegExp, isUnfinished, parseLine, ShellSyntaxError } from './parse';
import { shellBuiltins } from './commands/builtins';
import { FILE_COMMANDS } from './commands/files';
import { Session } from './session';
import { createHost } from './world';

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

  it('knows when a command goes on in the next line', () => {
    expect(isUnfinished('cat <<END')).toBe(true);
    expect(isUnfinished("cat > f <<'END'\na\nEND ")).toBe(true);
    expect(isUnfinished("cat > f <<'END'\na\nEND")).toBe(false);
    expect(isUnfinished('docker run \\')).toBe(true);
    expect(isUnfinished('docker run \\\n  nginx')).toBe(false);
    expect(isUnfinished("echo '<<END'")).toBe(false);
    expect(isUnfinished('echo hi # <<END')).toBe(false);
    expect(isUnfinished('wc -c <<< text')).toBe(false);
    expect(isUnfinished('echo a\\\\')).toBe(false);
    expect(() => parseLine('cat <<END\na')).toThrow('here-document');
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

describe('commands of several lines', () => {
  const open = () => {
    const host = createHost({ id: 'pc', name: 'pc', ip: '10.0.0.1', accounts: [{ name: 'ann', uid: 1000 }] }, NOW);
    const session = new Session({ world: { hosts: new Map([[host.id, host]]), now: NOW, facts: new Set(), scope: '10.0.0.0/24' }, host, user: 'ann', programs: FILE_COMMANDS, builtins: shellBuiltins([]) });
    const type = (...lines: string[]) => {
      const from = session.lines.length;
      for (const text of lines) session.send({ kind: 'line', text });
      return session.lines.slice(from).filter((line) => line.kind !== 'command').map((line) => line.text).join('\n');
    };
    return { session, type };
  };

  it('reads a here-document, with and without variables', () => {
    const { session, type } = open();
    expect(type('cat <<END')).toBe('');
    expect(session.prompt.text).toBe('> ');
    expect(type('name: $USER', '  indent: "kept" $(pwd)', 'END')).toBe('name: ann\n  indent: "kept" /home/ann');
    expect(session.prompt.text).toContain('ann@pc');
    expect(type("cat > note.txt <<'EOF' && wc -l note.txt", 'cost: $USER', '', 'EOF')).toBe('2 note.txt');
    expect(type('cat note.txt')).toBe('cost: $USER\n');
    expect(session.history.at(-2)).toBe("cat > note.txt <<'EOF' && wc -l note.txt");
  });

  it('joins lines that end with a backslash, and lets go with Ctrl+C', () => {
    const { session, type } = open();
    expect(type('echo one \\', '  two')).toBe('one two');
    expect(session.history.at(-1)).toBe('echo one two');
    type('cat <<END', 'text');
    session.send({ kind: 'cancel' });
    expect(session.prompt.text).toContain('ann@pc');
    expect(type('echo ok')).toBe('ok');
  });

  it('prints with printf and hands over text with <<<', () => {
    const { type } = open();
    expect(type("printf '%s=%d\\n' a 1 b 2")).toBe('a=1\nb=2');
    expect(type("printf 'node_modules\\n.env\\n'")).toBe('node_modules\n.env');
    expect(type('cat <<< "hello $USER"')).toBe('hello ann');
  });

  it('repeats commands with for, on one line or on several', () => {
    const { session, type } = open();
    expect(type('for x in a "b c" d; do echo "<$x>"; done')).toBe('<a>\n<b c>\n<d>');
    expect(type('for n in 1 2', 'do', '  echo $n | wc -l', 'done')).toBe('1\n1');
    expect(session.prompt.text).toContain('ann@pc');
    expect(type('for f in $(printf "x y"); do echo $f > $f.txt; done; cat x.txt y.txt')).toBe('x\ny');
    expect(type('for n in {1..4}; do echo $n; done | tail -n 1')).toBe('4');
  });

  it('gives a file the size its content stands for', () => {
    const { session, type } = open();
    const extra = session.extra as Map<string, unknown>;
    extra.set('dump', () => ({ out: 'short\n', weight: 5_000_000 }));
    type('dump > all.sql');
    expect(type('ls -l all.sql')).toContain(' 5000000 ');
    type('echo more >> all.sql');
    expect(type('ls -l all.sql')).toContain(' 5000005 ');
    type('echo new > all.sql');
    expect(type('ls -l all.sql')).toContain(' 4 ');
  });

  it('shows a remark nobody asked for', () => {
    const { session } = open();
    session.tell({ en: 'The phone rings.', vi: 'Điện thoại reo.' });
    expect(session.lines.at(-1)).toMatchObject({ kind: 'note', text: { en: 'The phone rings.' } });
  });
});
