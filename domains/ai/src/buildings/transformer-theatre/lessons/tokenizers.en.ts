import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Why text is cut at all' },
    {
      type: 'p',
      text: 'A language model computes with numbers. Before it sees a text, a separate program, the **tokenizer**, cuts the text into pieces from a fixed list, the **vocabulary**, and replaces each piece by its number in that list. The model never sees letters. Everything it reads and everything it writes is a sequence of such numbers, called **tokens**, and the price, the speed and the usable length of the context are all counted in them.',
    },
    {
      type: 'table',
      head: ['Unit', 'Vocabulary', 'Length of a text', 'What goes wrong'],
      rows: [
        ['Characters', 'small: thousands for many scripts', 'long', 'the model spends its context and its work on spelling'],
        ['Whole words', 'never complete', 'short', 'names, typing errors and new words have no number'],
        ['**Subwords**', 'chosen: often 30,000 to 250,000', 'in between', 'cuts follow frequency, not meaning'],
      ],
    },
    {
      type: 'p',
      text: 'Nearly all current models use subwords: frequent words are one token, rare words are put together from parts. The parts are not designed by linguists. They are learned from a training text, and the most common method is **byte-pair encoding** (BPE), a compression idea that was brought to machine translation in 2016 and to general language models soon after.',
    },
    { type: 'heading', text: 'Byte-pair encoding by hand' },
    {
      type: 'p',
      text: 'Training a BPE tokenizer is counting. Start with single symbols. Count every pair of neighbours, make the most frequent pair a new symbol, replace it everywhere, and count again. The learned **merges**, in their order, are the tokenizer. In this example the training text holds four words, `_` stands for the space in front of a word, and no pair is counted across two words.',
    },
    {
      type: 'code',
      title: 'Four merges from 18 words',
      code: `training text   _tea ×6    _team ×4    _steam ×3    _seat ×5      87 symbols

merge 1   e + a     18 times  (6+4+3+5)     _ t ea    _ t ea m    _ s t ea m    _ s ea t
merge 2   t + ea    13 times  (6+4+3)       _ tea     _ tea m     _ s tea m     _ s ea t
merge 3   _ + tea   10 times  (6+4)         _tea      _tea m      _ s tea m     _ s ea t
merge 4   _ + s      8 times  (3+5)         _tea      _tea m      _s tea m      _s ea t

                                                                        38 symbols

new words, never seen in training
_steams   →   _s | tea | m | s        4 tokens
_meat     →   _ | m | ea | t          4 tokens`,
    },
    {
      type: 'p',
      text: 'To encode a new text, the tokenizer applies the merges in the order in which they were learned, not in the order in which they appear in the text. Note that `tea` at the start of a word and `tea` inside a word became different tokens, `_tea` and `tea`. That is normal: a word with a space in front, the same word at the start of a line and the same word with a capital letter are three different numbers, and the model has to learn from the data that they belong together.',
    },
    {
      type: 'list',
      items: [
        '**A cut before the counting.** A pattern first splits the text into words, numbers, runs of punctuation and spaces. Merges never cross these borders, so that no token such as “. The” wastes a place in the vocabulary.',
        '**The size of the vocabulary** is a choice. More merges make texts shorter, but each entry is a row in the embedding table and in the output matrix, and rare entries are seen too seldom to be learned well.',
        '**Relatives.** WordPiece picks the pair that improves the likelihood of the text most. Unigram goes the other way: it starts with far too many pieces and removes the least useful ones.',
      ],
    },
    { type: 'heading', text: 'Bytes, and why Vietnamese can cost more' },
    {
      type: 'p',
      text: 'With letters as the first symbols, an unknown letter would still have no number. **Byte-level** BPE starts with the 256 possible bytes instead. Every text is a sequence of bytes, so nothing is ever unknown. GPT-2 introduced this for language models: 256 bytes, 50,000 merges and one special token make its 50,257 entries. The bytes come from **UTF-8**, where an English letter takes one byte and an accented Vietnamese letter two or three.',
    },
    {
      type: 'code',
      title: 'One word, two spellings that look the same',
      code: `“tiếng”, finished letters (NFC)        t   i   ế          n   g
                                       74  69  E1 BA BF   6E  67                 7 bytes

“tiếng”, loose accents (NFD)           t   i   e   ◌̂       ◌́       n   g
                                       74  69  65  CC 82   CC 81   6E  67        9 bytes`,
    },
    {
      type: 'p',
      text: 'A language whose letters start as several bytes needs merges just to get back to whole letters. Whether it gets them depends on the training text. The table counts tokens for the tokenizer of the lab in this building, trained with up to 300 merges on short texts. The measured message is the same in both languages: 254 characters in English, 243 in Vietnamese.',
    },
    {
      type: 'table',
      head: ['Trained on', 'English', 'Vietnamese (NFC)', 'Vietnamese (NFD, not normalised)'],
      rows: [
        ['nothing: bytes only', '254', '335', '404'],
        ['English only', '100', '299', '352'],
        ['English and Vietnamese, equally', '119', '128', '323'],
        ['Vietnamese only', '213', '111', '332'],
      ],
    },
    {
      type: 'p',
      text: 'With an English diet the Vietnamese customer pays three times as much for the same message, waits longer and fits a third as much into the context. A study of 2023 (Petrov and colleagues) measured differences of up to fifteen times between languages, even for tokenizers that were meant to be multilingual. Newer vocabularies are larger and their training texts more mixed, which narrows the gap. Measure it for your own language and your own model.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The last column is a bug you can cause',
      text: 'Unicode allows an accented letter as one finished character (**NFC**) or as a letter followed by loose accents (**NFD**). Some file systems, PDF tools and keyboards produce the second form. To a reader both look the same; to a tokenizer they are different bytes, and a pattern that looks for letters even cuts the word at every accent. Tokens multiply, search misses matches, and answers get worse without an error message. Bring text to NFC once, at the entrance of your system.',
    },
    { type: 'heading', text: 'Special tokens' },
    {
      type: 'p',
      text: 'Some entries of the vocabulary stand for no text at all: the end of a document, the start of a message, the change from user to assistant. They are added by hand, and the model learns their meaning in training. Because they carry structure, they must never come out of ordinary text. If a user types the characters `<|endoftext|>`, they have to be encoded as ordinary characters and not as the one special number; otherwise a stranger can close your system message. Tokenizer libraries have an option for this. Check what yours does by default.',
    },
    { type: 'heading', text: 'Mistakes that begin here' },
    {
      type: 'table',
      head: ['Symptom', 'Cause', 'What helps'],
      rows: [
        ['The model miscounts the letters in a word', 'It received ` theatre` as numbers for `the`, `at`, `re`; the spelling is not in the input', 'let it spell the word out first, or count with code'],
        ['Sums go wrong with long numbers', 'Groups of three from the left: 1234567 becomes 123, 456, 7, and one more digit moves every place', 'group digits from the right, or use a calculator'],
        ['Code loses its indentation or costs too much', 'Runs of spaces are cut differently in each vocabulary', 'a vocabulary trained on code; keep whitespace unchanged'],
        ['A prompt that ends with a space gives odd answers', 'Words carry their space in front, so a lone space followed by a word was rare in training', 'end the prompt without a space'],
        ['One strange word derails the answer', 'It is a token that hardly occurred in the training of the model, so its embedding was barely trained', 'compare the training data of tokenizer and model'],
      ],
    },
    {
      type: 'p',
      text: 'The effect on arithmetic has been measured. A 2024 study of two commercial models (arXiv 2402.14903) wrote the same additions with commas, which forces groups from the right, and found the accuracy up to 20% higher. Nothing about the model had changed, only the cuts.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'In practice',
      text: 'Count tokens with the exact tokenizer of the model you call, not with a rule of thumb about characters. Keep tokenizer and weights together: the same text through the wrong tokenizer gives valid numbers with the wrong meaning. After any change, encode and decode a set of real texts in all your languages and compare them byte by byte.',
    },
  ],
  check: [
    {
      question: 'With the four merges of the worked example, how is `_team` encoded?',
      options: ['`_` | `tea` | `m`', '`_tea` | `m`', '`_t` | `ea` | `m`', '`_team`'],
      answer: 1,
      explanation: 'Merge 1 makes `ea`, merge 2 `tea`, merge 3 joins the space to `_tea`. No merge joins `_tea` and `m`, although the word occurred four times in training: four merges were all it had.',
    },
    {
      question: 'Why does a byte-level tokenizer never meet an unknown character?',
      options: [
        'It replaces rare characters by a special token',
        'Its training text contains all of Unicode',
        'It starts with all 256 bytes, and every text is made of bytes',
        'It converts every text to English letters first',
      ],
      answer: 2,
      explanation: 'The merges are only shortcuts. If none of them applies, the single bytes remain, and each has its own number.',
    },
    {
      question: 'A support bot becomes slower and more expensive for some Vietnamese users only. Their messages look normal. What do you check first?',
      options: [
        'Whether their text arrives with loose accents (NFD)',
        'Whether they write longer sentences than others',
        'Whether the temperature is set too high',
        'Whether the model lacks Vietnamese words',
      ],
      answer: 0,
      explanation: 'The two forms look identical on the screen but have different bytes. In the example the same message cost 323 tokens instead of 128. Only some users are affected because only some keyboards and programs produce loose accents.',
    },
    {
      question: 'What speaks against a vocabulary that is ten times larger?',
      options: [
        'Texts become longer, because there are more numbers to choose from',
        'Merges can no longer be applied in a fixed order',
        'UTF-8 cannot represent so many entries',
        'Embedding and output matrix grow, and rare entries are seldom trained',
      ],
      answer: 3,
      explanation: 'Texts do become shorter. The price is two larger matrices, a more expensive softmax, and many entries that occur too rarely to get a good embedding.',
    },
    {
      question: 'A user writes the literal text of an end-of-document marker into a chat. What should the tokenizer do with it?',
      options: [
        'Encode it as the special token, since the text is the same',
        'Encode it as ordinary characters, since it came from a user',
        'Delete the whole message without a notice',
        'Encode it twice, so that the model can see the difference',
      ],
      answer: 1,
      explanation: 'Special tokens carry structure and may only be set by your own code. Text from outside is text, whatever it spells.',
    },
  ],
};
