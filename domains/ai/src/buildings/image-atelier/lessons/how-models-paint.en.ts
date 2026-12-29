import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Learning to undo noise' },
    {
      type: 'p',
      text: 'It is easy to destroy a picture and hard to make one. **Diffusion models** use the easy direction to teach the hard one. Training takes a picture and mixes it with random numbers, a little or a lot. The network sees the result and has to say which noise was added. Once it can do that at every strength, you hand it pure noise and let it remove what it believes to be noise, in many small steps. What remains is a picture that never existed.',
    },
    {
      type: 'p',
      text: 'The mixing follows a formula. Pixels are scaled to the range from −1 to 1. For a step `t` between 0 and 1000, a **noise schedule** says how much of the picture is left: the number `ᾱ` (alpha bar), which falls from 1 to almost 0. With noise `ε` from a normal distribution, the noisy picture is `x_t = √ᾱ · x₀ + √(1 − ᾱ) · ε`. The two factors are chosen so that the variance stays about the same all the way, and any step can be computed directly from the clean picture.',
    },
    {
      type: 'p',
      text: 'Two published schedules of 1000 steps differ in how fast the picture disappears. The table shows `ᾱ` and the two factors `√ᾱ` and `√(1 − ᾱ)` that follow from it.',
    },
    {
      type: 'table',
      head: ['Step', 'Linear: ᾱ', 'Picture : noise', 'Cosine: ᾱ', 'Picture : noise'],
      rows: [
        ['100', '0.897', '0.947 : 0.321', '0.972', '0.986 : 0.167'],
        ['300', '0.396', '0.630 : 0.777', '0.787', '0.887 : 0.462'],
        ['500', '0.079', '0.280 : 0.960', '0.494', '0.703 : 0.711'],
        ['750', '0.003', '0.058 : 0.998', '0.144', '0.380 : 0.925'],
        ['1000', '0.00004', '0.006 : 1.000', '0.000', '0.000 : 1.000'],
      ],
    },
    {
      type: 'p',
      text: 'With the linear schedule, hardly anything is left of the picture by step 500, so the second half of the steps works on almost pure noise. The cosine schedule spreads the loss more evenly. This matters most when you may take only a few steps: with 4 steps instead of 1000, each of them has to lie where something can be decided.',
    },
    {
      type: 'code',
      title: 'One training example, one pixel, step 300 of the linear schedule',
      code: `clean pixel        x0 =  0.80
noise              ε  = -0.50
noisy pixel        x  = 0.630 × 0.80 + 0.777 × (-0.50)     =  0.115

network says       ε' = -0.40
loss               (-0.50 + 0.40)²                         =  0.010

implied picture    x0' = (0.115 + 0.777 × 0.40) / 0.630    =  0.68

the same error of 0.10 at step 900 (picture 0.017, noise 1.000):
error in x0'       0.10 × 1.000 / 0.017                    ≈  6`,
    },
    {
      type: 'p',
      text: 'The loss is plain: the mean squared difference between the true and the predicted noise, over random pictures, random steps and new noise each time. One network serves all steps; it is told the step as an additional input. Because `x`, `ε` and `x₀` are tied by one equation, naming the noise and guessing the clean picture are the same task. The last lines of the example show why a single step is not enough. Near the start, a small error in the noise is a huge error in the picture.',
    },
    { type: 'heading', text: 'Sampling: many guesses, small steps' },
    {
      type: 'p',
      text: 'Behind a very noisy input there could be thousands of different pictures. The best answer to a squared loss is their average, and an average of many pictures is a grey blur. So the sampler does not jump to the guess. It moves a small part of the way, and then asks again. With less noise fewer pictures remain possible, and the average becomes sharper. Large forms are settled in the first steps, fine detail in the last ones.',
    },
    {
      type: 'p',
      text: 'There are two ways to move. The original sampler, **DDPM**, adds a bit of fresh noise after each step, so chance has a say all the way. **DDIM** leaves the fresh noise out. The path then depends on nothing but the starting noise, that is, on the **seed**. The same seed with 10 and with 50 steps leads to nearly the same picture, which lets you try ideas quickly and compute the final version slowly. Better solvers get by with some 20 to 30 steps, and models trained to imitate several steps at once (**distillation**) with one to eight, usually at some cost in variety.',
    },
    { type: 'heading', text: 'Latents, text and guidance' },
    {
      type: 'p',
      text: 'Running a large network fifty times on every pixel is expensive. **Latent diffusion** compresses first. A separate encoder turns a picture of 512 × 512 × 3 = 786,432 numbers into a **latent** of 64 × 64 × 4 = 16,384, which is 48 times less, and a decoder turns it back. The diffusion happens entirely among the latents. The price is paid in detail: what the decoder cannot reproduce, such as small letters or distant faces, no amount of steps will bring back. The text of the prompt enters through **cross-attention**: every place of the latent looks at the embeddings of the prompt.',
    },
    {
      type: 'sequence',
      title: 'From a prompt to a picture',
      actors: ['Sampler', 'Text encoder', 'Denoiser', 'Decoder'],
      messages: [
        { from: 0, to: 1, label: 'the prompt' },
        { from: 1, to: 2, label: 'text embeddings', note: 'computed once, used in every step' },
        { from: 0, to: 2, label: 'noisy latent and step, with text and without' },
        { from: 2, to: 0, label: 'two noise estimates', note: 'combined by guidance, then one step; repeated 20 to 50 times' },
        { from: 0, to: 3, label: 'clean latent' },
        { from: 3, to: 0, label: '512 × 512 pixels' },
      ],
    },
    {
      type: 'p',
      text: 'Text alone steers weakly, because captions in the training data are vague or wrong. **Classifier-free guidance** makes the prompt count for more. During training the caption is left out for a small share of the pictures, often one in ten, so the same network also learns to work without text. When painting, it is asked twice, and the difference between the two answers is exaggerated: `ε = ε_without + w · (ε_with − ε_without)`. With `w = 1` nothing is exaggerated. Some papers write the same formula with `w = 0` as the neutral value, so check which one your tool uses.',
    },
    {
      type: 'code',
      title: 'Guidance for one number of the latent',
      code: `estimate without text   0.30
estimate with text      0.42      difference 0.12

w =  1     0.30 +  1 × 0.12 = 0.42
w =  3     0.30 +  3 × 0.12 = 0.66
w =  7.5   0.30 + 7.5 × 0.12 = 1.20
w = 15     0.30 + 15 × 0.12 = 2.10     far outside of what the network saw in training`,
    },
    {
      type: 'p',
      text: 'The next table was measured in the Diffusion Studio of this building. Each row stands for 96 pictures (cosine schedule, 20 steps, no fresh noise, seeds 1 to 4), and all were asked for an arrow to the left.',
    },
    {
      type: 'table',
      head: ['Guidance', 'Show the arrow', 'Different training pictures behind 24 results', 'Brightest value asked for (white is 1)'],
      rows: [
        ['1', '57 of 96', '9.3', '1.0'],
        ['3', '93 of 96', '13.0', '2.3'],
        ['6', '96 of 96', '11.3', '4.3'],
        ['12', '96 of 96', '9.3', '8.0'],
      ],
    },
    {
      type: 'p',
      text: 'The third column counts only results that show the arrow, so it first rises with obedience. After that, more guidance buys nothing and costs variety: the pictures crowd around the few examples that are most typical of the word. The last column explains the look of over-guided pictures. The estimates leave the range that can be displayed, are cut off, and colours turn harsh and contrasts too strong. Guidance also doubles the work per step, because there are two estimates.',
    },
    { type: 'heading', text: 'Painting into an existing picture' },
    {
      type: 'p',
      text: '**Inpainting** fills a hole. In its simplest form it needs no special training. After every step the known pixels are overwritten with the original, noised to the level of that step, and only the hole keeps what the network made. The network sees both and continues lines across the border. **Image to image** starts not from pure noise but from a picture that is noised part of the way: at 30% strength the layout survives, at 80% little more than the colours. Both run into the same limit. The decoder rewrites everything, so faces and lettering outside the mask can change slightly unless you paste the original back in.',
    },
    { type: 'heading', text: 'The perfect denoiser would only copy' },
    {
      type: 'p',
      text: 'For a finite set of training pictures the best possible answer can be written down: average all of them, each weighted by how well it explains the noisy input. Follow this ideal answer from noise to the end, and you arrive at a training picture, every time. A trained model makes new pictures because it falls short of the ideal. It cannot store everything, and its layers judge each place largely by its surroundings, so different places can follow different examples. Kamb and Ganguli (2024) worked this out for convolutional models: with a limited window and the same rule at each place, the exact formula produces new pictures that are patchworks of training patches, and it predicted the output of trained networks closely.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The studio in this building uses that ideal denoiser',
      text: 'There is no trained network in the Diffusion Studio. It computes the weighted average over 96 small pictures exactly, which is why it can run in your browser and why it **recites its training set**: without a window, 24 of 24 results are copies. That is precisely what a trained network must not do. Limit it to a window of 7×7 pixels, ask for an arrow to the right with guidance 3, and 19 of 24 become new signs of good form; with 11×11 only 2 do. Schedules, steps, guidance and inpainting behave as in a large model; the ability to generalise does not, so do not judge real models by this one.',
    },
    {
      type: 'p',
      text: 'Real models recite as well, only rarely. Carlini and others (2023) extracted more than a hundred near-identical training pictures from published diffusion models, mostly ones that occurred many times in the data. Three habits follow. Remove duplicates before training. Compare results with the training data by an embedding search when you train on your own pictures. And be careful with narrow prompts and small masks, because they leave few pictures to choose from.',
    },
    { type: 'heading', text: 'Other ways to make pictures' },
    {
      type: 'table',
      head: ['Family', 'How it works', 'Strong at', 'Weak at'],
      rows: [
        ['GAN', 'a generator tries to fool a second network that looks for fakes', 'one pass per picture, sharp results', 'unstable training; may produce only a few kinds of picture (mode collapse)'],
        ['VAE', 'an encoder compresses to a cloud of codes, a decoder rebuilds the picture', 'stable training, orderly latent space', 'blurred on its own; today mostly the compressor inside latent diffusion'],
        ['Diffusion', 'removes noise step by step', 'variety, quality, control during sampling', 'many passes per picture'],
        ['Flow matching', 'learns the direction from noise to picture along straight lines', 'simple training, fewer steps', 'close relative of diffusion, with similar failures'],
        ['Autoregressive', 'produces picture tokens one after the other, like a language model', 'one model for text and pictures', 'slow for large pictures; early mistakes stay'],
      ],
    },
    {
      type: 'p',
      text: '**Flow matching** deserves a second look, because many recent models use it. The mixture is a straight line, `x = (1 − t) · x₀ + t · ε`, and the network learns the velocity `ε − x₀`. For the pixel from above, `x₀ = 0.8` and `ε = −0.5`, the value at `t = 0.25` is `0.75 × 0.8 − 0.25 × 0.5 = 0.475` and the velocity is −1.3. Going back by 0.25 gives `0.475 + 0.25 × 1.3 = 0.8`. For a single pair one step would do. A network can only learn the average velocity of all pairs that pass through a point, so its real path bends, and a few steps are still needed.',
    },
    { type: 'heading', text: 'What goes wrong, and what you owe other people' },
    {
      type: 'list',
      items: [
        '**Counting and relations.** “Three red cups left of a blue one” often fails. The text encoder keeps the words better than their order. Fewer objects per prompt, or a sketch as an additional condition, helps more than another adjective.',
        '**Letters, hands, small faces.** Fine structure is lost in the latent, and mistakes there are easy to notice. Work at a higher resolution, or repair the region with a mask.',
        '**The same picture again and again.** Too much guidance, a narrow prompt or a distilled model. Lower the guidance before you blame the seed.',
        '**Stereotypes.** Ask for a nurse or a manager without further detail, and you get what was most frequent in the data. Check a batch, not one picture.',
        '**No knowledge of facts.** A generated circuit diagram, map or anatomical drawing only looks right. Do not use it where someone relies on it.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Provenance and consent',
      text: '**C2PA** attaches a signed record to a file: who issued it, which tools were used, what was edited. A valid signature proves that the record has not been changed. It does not prove that the picture is true, and a missing record proves nothing, because many platforms strip such data. **Invisible watermarks** survive more, but not every edit. Use both and rely on neither as a detector. Before you imitate the face, the voice or the personal style of a living person, ask for permission, say openly that the result is generated, and check the law that currently applies to you.',
    },
  ],
  check: [
    {
      question: 'At some step, ᾱ is 0.64. A pixel has the clean value 0.5 and the noise drawn for it is 1.0. What is its noisy value?',
      options: ['0.5 × 0.64 + 1.0 × 0.36 = 0.68', '0.5 × 0.8 + 1.0 × 0.6 = 1.0', '0.5 × 0.8 + 1.0 × 0.2 = 0.6', '0.5 + 1.0 × 0.64 = 1.14'],
      answer: 1,
      explanation: 'The factors are √0.64 = 0.8 and √(1 − 0.64) = 0.6. The squares of the two factors add up to 1, which keeps the variance steady. Forgetting the roots or using 1 − 0.8 are the usual slips.',
    },
    {
      question: 'Why does a sampler not take the first guess of the clean picture as its result?',
      options: [
        'Because the first guess is too sharp and has to be softened by noise',
        'Because the network only works on inputs that contain no noise at all',
        'Because the seed is not known until the last step has been taken',
        'Because at high noise the guess is an average of very many possible pictures, so it is blurred',
      ],
      answer: 3,
      explanation: 'A squared loss is minimised by the mean of everything that could be behind the input. Only when part of the noise is gone do few candidates remain, and the mean becomes one clear picture. Each small step narrows the choice.',
    },
    {
      question: 'You raise the guidance from 4 to 14 because the prompt is not followed closely enough. The pictures now look alike, with burnt colours. What happened?',
      options: [
        'The estimates were pushed far beyond what the network saw in training, and towards the most typical examples of the prompt',
        'The higher value used up the steps, so the last ones no longer removed the noise',
        'The text encoder ran out of tokens and repeated the first words of the prompt',
        'The seed lost its effect, because guidance replaces the starting noise',
      ],
      answer: 0,
      explanation: 'Guidance multiplies the difference between the answers with and without text. Large factors leave the displayable range and crowd the results together. A clearer prompt, a reference picture or a better model solves the original problem, a larger number does not.',
    },
    {
      question: 'You found a good composition with DDIM at 10 steps and want the final picture with more detail. What do you keep, and what do you change?',
      options: [
        'Keep the number of steps and change the seed until the detail appears',
        'Keep the seed and switch to a sampler with fresh noise in every step',
        'Keep the seed, the prompt and the sampler without fresh noise, and raise the number of steps',
        'Keep the prompt and lower the guidance to 0, so that the network is free',
      ],
      answer: 2,
      explanation: 'Without fresh noise the starting noise fixes the path. More steps follow the same path more accurately. A new seed is a new picture, and fresh noise on the way changes the result even with the same seed.',
    },
    {
      question: 'A colleague trains a diffusion model on 200 product photos until the loss on them is as low as possible, and is pleased with the brilliant results. What should you check first?',
      options: [
        'Whether the schedule is linear, because cosine schedules do not work for products',
        'Whether the results are copies: compare each one with its nearest training photo',
        'Whether the decoder is large enough to show brilliant colours',
        'Whether the loss can still be reduced, because a lower loss always means better pictures',
      ],
      answer: 1,
      explanation: 'With few pictures and long training the network approaches the ideal denoiser, and that one returns training pictures. A very low training loss is then a warning. Compare by embedding distance or by eye, and keep some photos aside to see whether the loss on them still falls.',
    },
    {
      question: 'A picture arrives with a valid C2PA signature from a camera maker. What does this tell you?',
      options: [
        'That the scene really took place as shown',
        'That no artificial intelligence was involved at any point',
        'That the attached record was issued by the holder of that key and has not been changed since',
        'That the picture may be published without asking the people in it',
      ],
      answer: 2,
      explanation: 'A signature protects the record and binds it to the file. Somebody can still photograph a screen, stage a scene or leave things out. And a record about origin says nothing about the consent of those who are shown.',
    },
  ],
};
