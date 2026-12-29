import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One space for pictures and words' },
    {
      type: 'p',
      text: 'A picture encoder and a text encoder each turn their input into a vector. At first the two have nothing to do with each other. **Contrastive training**, known from the CLIP model, gives them a common space. It takes pairs of pictures and captions from the web, computes the similarity of every picture with every caption in the batch, and pulls the true pairs together while pushing all others apart. Nobody has to define classes, the captions are the labels. The Embedding Observatory explains similarity and vector search; here is what the training does with them.',
    },
    {
      type: 'code',
      title: 'A batch of three pairs, temperature 0.07',
      code: `cosine similarity     dog on a beach   red bus   bus stop in the rain
picture 1 (dog)            0.31           0.12           0.18
picture 2 (bus)            0.15           0.28           0.24
picture 3 (stop)           0.10           0.20           0.33

divided by 0.07, then softmax along each row     −ln(true pair)
picture 1                 0.818          0.054          0.128       0.201
picture 2                 0.091          0.581          0.328       0.543
picture 3                 0.031          0.131          0.838       0.177
                                                          mean      0.307
the same along each column (which picture fits a caption)           0.275
loss = (0.307 + 0.275) / 2 = 0.291          pure guessing: ln 3   = 1.099`,
    },
    {
      type: 'p',
      text: 'Most of the loss comes from picture 2, because a bus and a bus stop are hard to tell apart. Such **hard negatives** teach the most, which is one reason why these models are trained with thousands of pairs per batch. The **temperature** decides how strictly small differences count: cosine values lie close together, and dividing by 0.07 spreads them out. The model learns this number too.',
    },
    {
      type: 'p',
      text: 'The result can sort pictures into classes that it was never trained on (**zero-shot classification**). Write a sentence for each class, such as “a photo of a forklift”, embed the sentences, and take the one closest to the picture. The same vectors serve picture search by text. The limits follow from the training. A caption is squeezed into one vector, so “a dog bites a man” and “a man bites a dog” lie close together. Numbers and positions are barely represented. And what no caption mentions, such as hairline cracks in your product, is not separated.',
    },
    { type: 'heading', text: 'Language models that read pictures' },
    {
      type: 'stack',
      title: 'A vision-language model',
      layers: [
        { label: 'Language model', detail: 'reads picture tokens and text tokens in one sequence and answers in text', tone: 'primary' },
        { label: 'Projector', detail: 'a small network that merges neighbouring patches and brings them to the width of the language model' },
        { label: 'Vision encoder', detail: 'usually a pre-trained vision transformer, one vector per patch' },
        { label: 'Preparation', detail: 'scales the picture, sometimes cuts it into tiles; small print is won or lost here', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'To answer questions, one vector per picture is too little. A **vision-language model** keeps the vectors of the patches, translates them with a small network, and puts them into the context like words. From there on attention does the rest. This also means that a picture costs what tokens cost: money, time to the first token, and room in the KV cache. How many tokens depends on the design. Some models use a fixed number for every picture, some cut large pictures into tiles, and some, as in this example, let the number grow with the size.',
    },
    {
      type: 'code',
      title: 'Tokens for a model with 14-pixel patches, merged 2 × 2',
      code: `one token covers 28 × 28 pixels

224 × 224       8 ×  8  =     64 tokens
1288 × 728     46 × 26  =  1,196 tokens
A4, 150 dpi    1240 × 1754, rounded to 1232 × 1764
               44 × 63  =  2,772 tokens
               × 128 KiB per token (the 8B model of LLM Core) = 347 MiB of KV cache

print of 8 points at 150 dpi           8 / 72 × 150    = 16.7 pixels high
the page scaled to 768 pixels height   16.7 × 768/1754 =  7.3 pixels high`,
    },
    {
      type: 'p',
      text: 'The last two lines explain many disappointing results. A service that silently scales every picture to 768 pixels turns the small print of a contract into rows of blurred dots, and the model fills the gaps with what usually stands there. Find out what your service does with large pictures. If the text gets too small, cut the page into overlapping parts and send each one at full size.',
    },
    {
      type: 'list',
      items: [
        '**Counting.** Small numbers usually work; with a dozen similar objects, answers drift to plausible round numbers. For counts that matter, use a detector and count its boxes.',
        '**Positions.** Left and right, above and below, which line connects to which box: ask for coordinates or crops and check them.',
        '**Expectation beats pixels.** A clock in an advertisement shows ten past ten, so an unusual time may be read as ten past ten. An unreadable invoice number comes back as a well-formed one that is wrong. Allow the answer “not readable” explicitly, and offer it as a value in the output format.',
        '**Text in a picture is input from outside.** A sentence on a photographed note can act like an instruction. Treat it like any other untrusted text; the Prompt Studio shows how.',
      ],
    },
    { type: 'heading', text: 'Documents: OCR or a vision model' },
    {
      type: 'table',
      head: ['', 'OCR with rules or a text model', 'Vision-language model on the page'],
      rows: [
        ['Output', 'characters with positions and a confidence for each', 'the answer in the form you ask for'],
        ['Good at', 'clean print, long pages, exact numbers', 'tables without lines, stamps, handwriting in context, mixed layouts'],
        ['Typical error', 'a character: 8 instead of B, a lost decimal point', 'a plausible invention: a missing line filled in, two columns swapped'],
        ['How errors show', 'low confidence, impossible words', 'hardly at all; the text reads well'],
        ['Cost', 'low, runs on a CPU', 'thousands of tokens per page'],
      ],
    },
    {
      type: 'p',
      text: 'The two make different mistakes, and that is useful. For amounts and account numbers run both and compare. Check what can be checked by arithmetic: do the items add up to the total, does the check digit fit, does the date exist. Send only the pages where something disagrees to a person. Digital PDF files often contain the text already; read it out before you turn the page into a picture.',
    },
    { type: 'heading', text: 'From sound to text' },
    {
      type: 'p',
      text: 'Sound arrives as a long row of numbers, for speech usually 16,000 per second. That is enough for frequencies up to 8,000 Hz, half the sampling rate. A telephone line with 8,000 samples stops at 4,000 Hz, where much of the difference between “s” and “f” is lost, so test with recordings from the real channel. The row is cut into overlapping windows, typically 25 ms long and 10 ms apart. For each window one computes how much energy lies in, say, 80 frequency bands that are spaced the way we hear (**mel scale**). Put side by side, these columns form a **spectrogram**: a picture of sound, time from left to right, pitch from bottom to top.',
    },
    {
      type: 'code',
      title: 'Thirty seconds of speech, in numbers',
      code: `samples            30 × 16,000                 = 480,000
one window         25 ms × 16 samples per ms   =     400 samples
step               10 ms                       =     160 samples
columns            30 s / 10 ms                =   3,000
spectrogram        3,000 columns × 80 bands    = 240,000 numbers
after a convolution with stride 2              =   1,500 positions for the encoder`,
    },
    {
      type: 'p',
      text: 'Everything from the first lesson applies again: convolutions reduce the picture, a transformer relates its parts. For the output there are two common designs. An **encoder-decoder** listens to a whole passage and then writes the text token by token, like a translator. It is accurate and can add punctuation, but it needs the passage first. **CTC** and **transducer** models decide while the sound comes in and therefore suit live captions. The first kind has a dangerous habit. Its decoder is a language model, and when it is given silence or music it may write fluent sentences that nobody said. Cut out passages without speech before recognition (**voice activity detection**) and be suspicious of repeated phrases.',
    },
    {
      type: 'code',
      title: 'Word error rate, by hand',
      code: `said         please  send  the  parts  to  gate  four  today
recognised   please  send   -   parts  to  gate  for   to day

deleted      the                         1
replaced     four → for, today → to      2
added        day                         1

WER = (2 + 1 + 1) / 8 words said = 50%`,
    },
    {
      type: 'p',
      text: 'The **word error rate** (WER) counts the fewest replacements, deletions and additions that turn one text into the other, divided by the number of words that were said. It can exceed 100%. Before counting, both texts are brought to the same form: lower case, no punctuation, numbers written the same way. Different rules give different figures, so never compare two that were normalised in different ways. And the WER weighs all words alike. “Do not open gate four”, recognised as “do open gate four”, has an error rate of 20% and means the opposite. Count names, numbers and negations separately.',
    },
    { type: 'heading', text: 'From text to sound' },
    {
      type: 'p',
      text: '**Speech synthesis** first turns the text into something speakable: “3/4” can be a date, a fraction or a gate, and this step causes more complaints than the sound of the voice. A model then produces a spectrogram, which a second network, the **vocoder**, turns into a waveform. Newer systems produce compressed sound tokens, one after the other, the way a language model produces text. They sound more alive and can imitate a voice from a few seconds of recording, which is why the consent of the speaker comes before the technology. They can also skip or repeat words, so let a recogniser listen to the result and compare.',
    },
    {
      type: 'sequence',
      title: 'A voice assistant: where 1.3 seconds go (example figures)',
      actors: ['Caller', 'Recognition', 'Language model', 'Synthesis'],
      messages: [
        { from: 0, to: 1, label: 'speech, while it is being spoken', note: 'waits 500 ms of silence to be sure the sentence has ended' },
        { from: 1, to: 2, label: 'final text', note: '+ 150 ms' },
        { from: 2, to: 3, label: 'first sentence of the answer', note: '+ 450 ms' },
        { from: 3, to: 0, label: 'first sound', note: '+ 200 ms' },
      ],
    },
    {
      type: 'p',
      text: 'The largest single item is waiting for the caller to finish. Shorten the pause and you interrupt people who think; lengthen it and the assistant feels slow. Each stage passes its result on before it is complete, and the caller must be able to interrupt. Models that take in and produce sound directly save the detour through text and keep the tone of voice. In exchange you lose the transcript as a place to check and log, unless you produce one in addition.',
    },
    { type: 'heading', text: 'Measuring it' },
    {
      type: 'table',
      head: ['Task', 'Common score', 'What it hides'],
      rows: [
        ['Search for pictures by text', 'recall among the first k results', 'how similar the wrong candidates were'],
        ['Questions about pictures', 'share of right answers', 'questions that can be answered without the picture'],
        ['Reading documents', 'share of fields that are exactly right', 'which fields: a wrong amount costs more than a wrong street'],
        ['Speech recognition', 'word error rate', 'negations and numbers; groups of speakers for whom it is much worse'],
        ['Speech synthesis', 'listening tests, plus the error rate of a recogniser', 'names, abbreviations, long texts'],
        ['Generated pictures', 'distance between the feature statistics of real and generated sets (FID), preference tests', 'copies of training pictures score very well'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Take the picture away',
      text: 'Before you believe a score for questions about pictures, ask the same questions **without the picture**. If the model still gets 55% right, those points come from habits of language: bananas are yellow, and the answer to “is there a …” is mostly yes. Only what lies above this baseline has been seen. The Evaluation Range shows how many examples you need and how to read results by group.',
    },
  ],
  check: [
    {
      question: 'In contrastive training, picture 2 has the similarities 0.15, 0.28 and 0.24 to three captions; the second is the right one. What does the loss do with this row?',
      options: [
        'Nothing, because the right caption already has the highest value',
        'It raises all three similarities, because all captions come from the same batch',
        'It raises 0.28 and lowers the others, 0.24 most, because this wrong caption gets the larger share of the softmax',
        'It replaces the caption with the value 0.24, because it is closest to the threshold',
      ],
      answer: 2,
      explanation: 'The softmax gives the right pair 58% and the caption with 0.24 another 33%. The gradient is proportional to these shares, so the hard negative is pushed away most. Being ranked first is not enough as long as the share is below 100%.',
    },
    {
      question: 'A model uses 14-pixel patches and merges 2 × 2 of them into one token. How many tokens does a picture of 560 × 840 pixels cost?',
      options: ['600', '2,400', '470', '64'],
      answer: 0,
      explanation: 'One token covers 28 × 28 pixels: 560 / 28 = 20 and 840 / 28 = 30, so 600. The figure 2,400 counts patches before merging, and 64 is right only for 224 × 224 pixels.',
    },
    {
      question: 'Your service reads delivery notes with a vision-language model. Now and then a batch number is wrong although it looks perfectly valid. What helps most?',
      options: [
        'Raising the temperature, so that the model considers more alternatives',
        'Asking the model to be careful and to double-check every number',
        'Accepting only answers of the correct length, because wrong numbers have another length',
        'Sending the region at full resolution, allowing “not readable”, and comparing with OCR or a check digit',
      ],
      answer: 3,
      explanation: 'Invented numbers have the right form, so a format check does not catch them, and an appeal to care adds no pixels. More resolution gives the model something to see, a permitted refusal removes the pressure to guess, and an independent reading reveals the rest.',
    },
    {
      question: 'Said: “turn off pump two now” (5 words). Recognised: “turn of pump to now please”. What is the word error rate?',
      options: ['40%, because two of the five words are wrong', '60%, because two words are replaced and one is added', '50%, because three of the six recognised words are wrong', '20%, because only one word is additional'],
      answer: 1,
      explanation: 'Two replacements (off → of, two → to) and one addition (please) make 3 errors, divided by the 5 words that were said. The length of the recognised text is not the denominator, which is why the rate can even exceed 100%.',
    },
    {
      question: 'Transcripts of a call centre contain fluent sentences at places where the caller was on hold. What is the most likely cause?',
      options: [
        'The decoder of the recogniser is a language model and also writes something plausible for silence or music',
        'The sampling rate is too high, so the model hears frequencies that people cannot hear',
        'The word error rate was computed without removing punctuation',
        'The spectrogram has too few bands, so silence looks like a deep voice',
      ],
      answer: 0,
      explanation: 'An encoder-decoder always continues a text, whether or not there is speech in the sound. Cut out passages without speech first, and flag segments with low probability or repeated phrases. The other options do not create whole sentences.',
    },
    {
      question: 'A new model answers 71% of 400 questions about pictures correctly, the old one 68%. Both reach 60% when the pictures are left out. How do you read this?',
      options: [
        'The new model is clearly better, because 71 is more than 68',
        'Both models are useless, because they work without pictures as well',
        'Most points come from language habits, and 3 points on 400 questions may be chance; build questions that need the picture',
        'The test is too hard, because nobody reaches 100%',
      ],
      answer: 2,
      explanation: 'Only 8 and 11 points lie above the blind baseline. The uncertainty of a share near 70% with 400 questions is about ±4.5 points, so the difference between the models is not established. Questions that cannot be guessed give a test with more to say.',
    },
  ],
};
