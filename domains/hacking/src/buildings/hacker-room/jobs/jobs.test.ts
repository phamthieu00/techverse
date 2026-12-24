import { describe, expect, it } from 'vitest';
import type { InputEvent } from '@techverse/practice-room';
import { climbToRoot } from './climb-to-root';
import { firstContact } from './first-contact';
import { missingSlash } from './missing-slash';
import { INTRUDER, nightShift, NOISE } from './night-shift';
import { hostOf, MIA_PASSWORD, SHOP } from './paperboat';
import { JobRun, type Job } from './types';
import { weakPassword } from './weak-password';

const JOBS: Job[] = [firstContact, missingSlash, weakPassword, climbToRoot, nightShift];

const type = (run: JobRun, ...lines: string[]) => {
  for (const text of lines) run.send({ kind: 'line', text });
};
const printed = (run: JobRun): string => run.session.lines.map((line) => (typeof line.text === 'string' ? line.text : line.text.en)).join('\n');
const done = (run: JobRun): string[] => run.job.objectives.filter((objective) => run.isDone(objective.id)).map((objective) => objective.id);

/** Follows the job's own worked solution up to, and not including, one objective. */
function follow(job: Job, until?: string): JobRun {
  const run = new JobRun(job);
  for (const objective of job.objectives) {
    if (objective.id === until) break;
    type(run, ...objective.commands);
  }
  return run;
}

/** A run that has finished the attack, sitting at the workbench. */
const defending = (job: Job): JobRun => {
  const run = follow(job, job.objectives.find((objective) => objective.phase === 'defend')?.id);
  expect(run.phase).toBe('defend');
  return run;
};

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (_, job) => {
  it('is finished by its own worked solution, one objective after the other', () => {
    const run = new JobRun(job);
    expect(done(run)).toEqual([]);
    for (const objective of job.objectives) {
      expect(run.phase, `phase before ${objective.id}`).toBe(objective.phase);
      type(run, ...objective.commands);
      expect(run.isDone(objective.id), `${objective.id}\n${printed(run)}`).toBe(true);
    }
    expect(run.finished).toBe(true);
    expect(run.mistakes).toBe(0);
    expect(run.session.world.facts).not.toContain('out-of-scope');
  });

  it('starts its defence with something left to repair', () => {
    const run = follow(job, job.objectives.find((objective) => objective.phase === 'defend')?.id);
    const open = job.objectives.filter((objective) => objective.phase === 'defend' && !run.isDone(objective.id));
    expect(open.length).toBeGreaterThanOrEqual(2);
    expect(run.finished).toBe(false);
  });

  it('comes back the same when its input is replayed', () => {
    const run = follow(job);
    const events: InputEvent[] = JSON.parse(JSON.stringify(run.events));
    const again = new JobRun(job, events);
    expect(again.session.lines).toEqual(run.session.lines);
    expect(again.finished).toBe(true);
    expect(done(again)).toEqual(done(run));
  });

  it('says everything in both languages', () => {
    for (const text of [job.brief, job.handover, job.debrief, ...job.objectives.flatMap((objective) => [objective.text, objective.hint])]) {
      expect(text.en.trim()).not.toBe('');
      expect(text.vi.trim()).not.toBe('');
      expect(text.vi).not.toBe(text.en);
    }
    expect(new Set(job.objectives.map((objective) => objective.id)).size).toBe(job.objectives.length);
    expect(job.objectives.at(-1)?.final).toBe(true);
  });
});

describe('the five jobs together', () => {
  const answer = (job: Job, command: string): string => {
    const run = new JobRun(job);
    type(run, command);
    return printed(run);
  };

  it('find what the earlier jobs closed still closed', () => {
    expect(answer(firstContact, `nmap -p 6379 ${SHOP}`)).toContain('6379/tcp open');
    for (const job of [missingSlash, weakPassword, climbToRoot, nightShift]) expect(answer(job, `nmap -p 6379 ${SHOP}`), job.id).toContain('6379/tcp closed');

    expect(answer(missingSlash, `curl http://${SHOP}/static../.env`)).toContain('SESSION_SECRET');
    for (const job of [weakPassword, climbToRoot, nightShift]) {
      expect(answer(job, `curl http://${SHOP}/static../.env`), job.id).not.toContain('SESSION_SECRET');
      expect(answer(job, `curl -i http://${SHOP}/static/logo.svg`), job.id).toContain('200 OK');
    }

    const before = new JobRun(weakPassword);
    type(before, 'ssh mia@10.10.5.30');
    expect(before.session.prompt.text).toContain("mia@10.10.5.30's password:");
    expect(answer(nightShift, 'ssh mia@10.10.5.30')).toContain('Permission denied (publickey)');
  });
});

describe('first-contact', () => {
  it('accepts a firewall instead of a changed bind address', () => {
    const run = defending(firstContact);
    type(run, `ssh ops@${SHOP}`, 'sudo ufw allow 22/tcp', 'sudo ufw allow 80/tcp', 'sudo ufw --force enable', 'exit', `redis-cli -h ${SHOP} PING`);
    expect(run.finished).toBe(true);
  });

  it('accepts a password that the shop knows too, but not a short one', () => {
    const run = defending(firstContact);
    type(run, `ssh ops@${SHOP}`, "sudo sed -i 's/^# requirepass .*/requirepass boat/' /etc/redis/redis.conf", 'sudo systemctl restart redis-server');
    expect(run.isDone('unreachable')).toBe(false);
    type(run, "sudo sed -i 's/^requirepass .*/requirepass 0f3c9a7be21d44c8b5/' /etc/redis/redis.conf", 'sudo systemctl restart redis-server');
    expect(run.isDone('unreachable')).toBe(true);
    // The shop cannot reach its own carts any more.
    expect(run.isDone('still-open')).toBe(false);
    type(run, "sudo sed -i 's|redis://|redis://:0f3c9a7be21d44c8b5@|' /srv/shop/.env", 'sudo systemctl restart shop', 'exit', `redis-cli -h ${SHOP} KEYS "*"`);
    expect(run.finished).toBe(true);
  });

  it('does not count a changed file before the restart, or a stopped Redis', () => {
    const run = defending(firstContact);
    type(run, `ssh ops@${SHOP}`, "sudo sed -i 's/^bind .*/bind 127.0.0.1/' /etc/redis/redis.conf");
    expect(run.isDone('unreachable')).toBe(false);
    type(run, 'sudo systemctl stop redis-server');
    expect(done(run)).toContain('unreachable');
    expect(run.isDone('still-open')).toBe(false);
  });

  it('notices an administrator who is locked out by the firewall', () => {
    const run = defending(firstContact);
    type(run, `ssh ops@${SHOP}`, 'sudo ufw allow 80/tcp', 'sudo ufw --force enable');
    expect(run.isDone('unreachable')).toBe(true);
    expect(run.isDone('still-open')).toBe(false);
  });
});

describe('missing-slash', () => {
  it('is not fooled by hiding one file, or by an unloaded change', () => {
    const run = defending(missingSlash);
    type(run, `ssh ops@${SHOP}`, 'sudo chmod 600 /srv/shop/.env');
    expect(run.isDone('closed')).toBe(false);
    type(run, 'sudo chmod 644 /srv/shop/.env', "sudo sed -i 's|location /static {|location /static/ {|' /etc/nginx/sites-enabled/shop");
    expect(run.isDone('closed')).toBe(false);
    type(run, 'sudo systemctl reload nginx');
    expect(run.isDone('closed')).toBe(true);
  });

  it('takes root instead of alias, written in the editor', () => {
    const run = defending(missingSlash);
    type(run, `ssh ops@${SHOP}`, 'sudo nano /etc/nginx/sites-enabled/shop');
    const text = run.session.editor?.text ?? '';
    run.send({ kind: 'save', text: text.replace('alias /srv/shop/static/;', 'root /srv/shop;') });
    type(run, 'sudo systemctl restart nginx');
    expect(done(run)).toEqual(expect.arrayContaining(['closed', 'still-serving']));
  });

  it('drops the tick again when the pictures break', () => {
    const run = defending(missingSlash);
    expect(run.isDone('still-serving')).toBe(true);
    type(run, `ssh ops@${SHOP}`, "sudo sed -i 's|location /static {|location /images/ {|' /etc/nginx/sites-enabled/shop", 'sudo systemctl reload nginx');
    expect(run.isDone('still-serving')).toBe(false);
  });
});

describe('weak-password', () => {
  it('finds nothing useful with the plain list alone', () => {
    const run = new JobRun(weakPassword);
    type(run, 'john --format=raw-md5 --wordlist=wordlists/common.txt loot/users.txt');
    expect(run.isDone('crack')).toBe(false);
    expect(printed(run)).toContain('(jonas)');
  });

  it('is not fooled by the main file while the drop-in still says yes', () => {
    const run = defending(weakPassword);
    type(run, 'ssh ops@10.10.5.30', "sudo sed -i 's/^#PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config", 'sudo systemctl reload ssh');
    expect(run.isDone('keys-only')).toBe(false);
    type(run, 'sudo rm /etc/ssh/sshd_config.d/50-cloud-init.conf', 'sudo systemctl reload ssh');
    expect(run.isDone('keys-only')).toBe(true);
  });

  it('refuses a new password that falls to the same attack', () => {
    const run = defending(weakPassword);
    type(run, 'ssh ops@10.10.5.30', 'sudo passwd mia', 'Warehouse2027!', 'Warehouse2027!');
    expect(run.isDone('retire')).toBe(false);
    type(run, 'sudo passwd mia', 'kq7-tuba-lantern-orbit', 'kq7-tuba-lantern-orbit');
    expect(run.isDone('retire')).toBe(true);
    expect(printed(run)).not.toContain('kq7-tuba');
    expect(printed(run)).not.toContain(`password: ${MIA_PASSWORD}`);
  });

  it('does not accept deleting the account', () => {
    const run = defending(weakPassword);
    type(run, 'ssh ops@10.10.5.30', 'sudo userdel mia');
    expect(run.isDone('retire')).toBe(false);
    expect(run.isDone('still-in')).toBe(false);
  });
});

describe('climb-to-root', () => {
  const viaCron = (): JobRun => {
    const run = new JobRun(climbToRoot);
    type(run, 'ssh mia@10.10.5.30', "echo 'cp /bin/bash /tmp/rootbash; chmod 4755 /tmp/rootbash' >> /opt/backup/run.sh", 'sleep 60', '/tmp/rootbash -p', 'cat /root/flag.txt', 'exit', 'exit');
    return run;
  };

  it('can be climbed through the script that cron runs', () => {
    const run = viaCron();
    expect(run.phase).toBe('defend');
  });

  it('sees what the learner left behind, and that cron brings it back', () => {
    const run = viaCron();
    type(run, 'ssh ops@10.10.5.30', 'sudo rm /tmp/rootbash');
    expect(run.isDone('clean')).toBe(false);
    type(run, 'sleep 60', 'ls -l /tmp');
    expect(printed(run)).toMatch(/-rwsr-xr-x .* rootbash/);
    type(run, "sudo sed -i '/rootbash/d' /opt/backup/run.sh", 'sudo rm /tmp/rootbash');
    expect(run.isDone('clean')).toBe(true);
  });

  it('needs the folder closed as well as the script', () => {
    const run = defending(climbToRoot);
    type(run, 'ssh ops@10.10.5.30', 'sudo chmod 755 /opt/backup/run.sh');
    expect(run.isDone('cron')).toBe(false);
    type(run, 'sudo chmod go-w /opt/backup');
    expect(run.isDone('cron')).toBe(true);
  });

  it('does not accept taking everything away', () => {
    const run = defending(climbToRoot);
    type(run, 'ssh ops@10.10.5.30', 'sudo rm /etc/sudoers.d/backup-cleanup /etc/cron.d/backup');
    expect(done(run)).toEqual(expect.arrayContaining(['sudo', 'cron']));
    expect(run.isDone('works')).toBe(false);
  });

  it('does not accept a narrower pattern that still ends in a star', () => {
    const run = defending(climbToRoot);
    type(run, 'ssh ops@10.10.5.30', "echo 'mia ALL=(root) NOPASSWD: /usr/bin/find /srv/backups -mtime *' | sudo tee /etc/sudoers.d/backup-cleanup");
    expect(run.isDone('sudo')).toBe(false);
  });
});

describe('night-shift', () => {
  it('counts wrong reports and explains the loud address', () => {
    const run = new JobRun(nightShift);
    type(run, `ssh ops@${SHOP}`, "grep Failed /var/log/auth.log | awk '{print $(NF-3)}' | sort | uniq -c | sort -nr", `report ip ${NOISE}`, 'report account ops');
    expect(run.mistakes).toBe(2);
    expect(printed(run)).toContain('failed every single time');
    type(run, `report ip ${INTRUDER}`);
    expect(run.isDone('ip')).toBe(true);
    expect(run.mistakes).toBe(2);
  });

  it('loses the tick when the hidden script restores the account', () => {
    const run = defending(nightShift);
    type(run, 'sudo userdel sysupd');
    expect(run.isDone('persistence')).toBe(false);
    type(run, 'sleep 300', 'grep sysupd /etc/passwd');
    expect(run.session.lines.at(-1)?.text).toContain('sysupd:x:0:0');
  });

  it('sees that a deny rule behind an allow rule does nothing', () => {
    const run = defending(nightShift);
    type(run, 'sudo pkill -KILL -t pts/1', 'sudo ufw allow 22/tcp', 'sudo ufw allow 80/tcp', `sudo ufw deny from ${INTRUDER}`, 'sudo ufw --force enable');
    expect(run.isDone('out')).toBe(false);
    type(run, `sudo ufw insert 1 deny from ${INTRUDER}`);
    expect(run.isDone('out')).toBe(true);
  });

  it('gives the administrator a terminal of their own beside the intruder', () => {
    const run = defending(nightShift);
    const terminals = hostOf(run.session, 'shop').logins.map((login) => login.tty);
    expect(terminals).toHaveLength(2);
    expect(new Set(terminals).size).toBe(2);
    type(run, 'sudo pkill -KILL -t pts/1');
    expect(hostOf(run.session, 'shop').logins.map((login) => login.user)).toEqual(['ops']);
  });

  it('keeps the pipeline alive', () => {
    const run = defending(nightShift);
    expect(run.isDone('business')).toBe(true);
    type(run, 'sudo rm /home/deploy/.ssh/authorized_keys');
    expect(run.isDone('credentials')).toBe(false);
    expect(run.isDone('business')).toBe(false);
    expect(hostOf(run.session, 'shop').logins.some((login) => login.from === INTRUDER)).toBe(true);
  });
});
