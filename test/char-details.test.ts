import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { Dictionary } from '../src/main/lookup';

// A few CC-CEDICT lines, so these tests don't need the downloaded dictionary.
const SAMPLE = `
中 中 [zhong1] /within/among/in/middle/center/
中 中 [zhong4] /to hit (the mark)/to win (a prize)/
中國 中国 [Zhong1 guo2] /China/
中心 中心 [zhong1 xin1] /center/heart/core/
其中 其中 [qi2 zhong1] /among/in/included among these/
中華人民共和國 中华人民共和国 [Zhong1 hua2 Ren2 min2 Gong4 he2 guo2] /People's Republic of China/
中 中 [Zhong1] /surname Zhong/
`;

let dict: Dictionary;
before(() => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'hanzi-buddy-test-')), 'cedict.txt');
  writeFileSync(file, SAMPLE);
  dict = new Dictionary(file);
});

describe('charDetails', () => {
  it('lists each reading with its meanings, the in-context one first', () => {
    const { readings } = dict.charDetails('中', 'zhòng');
    assert.deepEqual(
      readings.map((r) => [r.pinyin, r.tone]),
      [
        ['zhòng', 4],
        ['zhōng', 1],
      ],
    );
    assert.ok(readings[0].defs.includes('to hit (the mark)'));
  });

  it('leaves out the surname entry when the character has other readings', () => {
    assert.ok(!dict.charDetails('中', 'zhōng').readings.some((r) => r.defs.includes('surname Zhong')));
  });

  it('finds words containing the character, in simplified form, two-character words first', () => {
    const words = dict.charDetails('中', 'zhōng').words.map((w) => w.hanzi);
    assert.deepEqual(words.slice(0, 3).sort(), ['中国', '中心', '其中']);
    assert.ok(!words.includes('中華人民共和國'));
    assert.ok(!words.includes('中华人民共和国'), 'words longer than four characters are left out');
    assert.equal(dict.charDetails('中', 'zhōng').words.find((w) => w.hanzi === '中心')?.pinyin, 'zhōngxīn');
  });

  it('works from the traditional form too', () => {
    assert.deepEqual(
      dict.charDetails('國', 'guó').words.map((w) => w.hanzi),
      ['中國'],
    );
  });

  it('falls back to pinyin-pro readings for characters missing from the dictionary', () => {
    const { readings, words } = new Dictionary().charDetails('行', 'háng');
    assert.equal(readings[0].pinyin, 'háng');
    assert.equal(readings[0].tone, 2);
    assert.ok(readings.some((r) => r.pinyin === 'xíng'));
    assert.deepEqual(words, []);
  });
});
