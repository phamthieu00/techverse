import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The loop' },
    {
      type: 'p',
      text: 'Training repeats four moves: take a **batch** of examples, run it forward, compute the gradients backward, and let the **optimizer** change the weights. One such round is a **step**. When every example has been used once, an **epoch** is over. With 50,000 examples and batches of 128, an epoch has 391 steps, the last one with a smaller batch.',
    },
    {
      type: 'code',
      title: 'The same loop in PyTorch',
      code: `for epoch in range(epochs):
    model.train()
    for x, y in train_loader:
        loss = loss_fn(model(x), y)
        optimizer.zero_grad()      # gradients add up unless you clear them
        loss.backward()
        optimizer.step()

    model.eval()                   # dropout off, stored statistics on
    with torch.no_grad():
        validate(model, val_loader)`,
    },
    {
      type: 'p',
      text: 'A batch is a sample, so its gradient is an estimate with noise. Larger batches give a calmer estimate and use the hardware better, but fewer steps per epoch. Smaller batches shake the path, which often does no harm and sometimes helps to leave flat places.',
    },
    { type: 'heading', text: 'The learning rate decides first' },
    {
      type: 'p',
      text: 'Of all settings this one matters most. In a valley with curvature `c`, plain gradient descent diverges as soon as the rate exceeds `2 / c`, and the steepest direction of the network sets that limit for all others. Try rates a factor of three to ten apart, take the largest one that is still stable, and go a little below it. In the lab with the three landscapes you can feel this border.',
    },
    {
      type: 'list',
      items: [
        '**Warm-up**: start with a tiny rate and raise it over the first few hundred or thousand steps, while the weights are still in a rough place.',
        '**Decay**: let the rate fall towards the end, often along a cosine, so that the noise of the batches fades and the network settles.',
        '**Clipping**: limit the length of the whole gradient, usually to 1, so that one strange batch cannot ruin a long run.',
      ],
    },
    {
      type: 'table',
      head: ['Optimizer', 'Idea', 'Good for', 'Watch out'],
      rows: [
        ['SGD', 'Step against the gradient', 'Understanding, simple problems', 'Crawls through ravines'],
        ['SGD with momentum', 'Keeps a running direction, so that zigzags cancel out', 'Networks for images', 'With momentum 0.9, a constant slope is followed ten times as fast; lower the rate accordingly'],
        ['Adam', 'Divides each step by the usual size of that gradient', 'A robust start for almost everything', 'Stores two extra numbers per weight'],
        ['AdamW', 'Adam with weight decay applied to the weights directly', 'Transformers, fine-tuning', 'Bias and normalisation weights are usually left out of the decay'],
      ],
    },
    { type: 'heading', text: 'Where the weights start' },
    {
      type: 'p',
      text: 'If all weights start equal, all neurons of a layer compute the same, receive the same gradient and stay copies for ever. So weights start **random**. Their size matters too, because each layer multiplies the signal. If a layer enlarges it by half, twenty layers enlarge it 3,300 times; if a layer loses a tenth, twenty layers keep only 12%. The rules of Xavier (variance around `1 / inputs`) and He (`2 / inputs`, for ReLU) keep the signal at a steady size.',
    },
    {
      type: 'p',
      text: 'On the way back the slopes of the activations are multiplied in as well. A sigmoid passes on at most a quarter, so after ten layers at most `0.25¹⁰`, about one millionth, is left. This is the **vanishing gradient**, and it is the reason why deep networks were hard to train for a long time. Four habits solved most of it:',
    },
    {
      type: 'list',
      items: [
        'ReLU and its relatives, whose slope is about 1 where they are active.',
        'Starting weights scaled to the size of the layer.',
        '**Normalisation** inside the network (batch norm, layer norm, RMS norm), which brings the numbers back to a standard size at every layer.',
        '**Residual connections**, `x + f(x)`, which give the gradient a way back that skips the multiplication.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Standardise the inputs as well',
      text: 'Bring every numeric column to mean 0 and deviation 1, using the mean and deviation of the **training** set only, and store both numbers with the model. Forgetting this in production feeds the network numbers it has never seen, and no error message will tell you.',
    },
    { type: 'heading', text: 'Learning the rule or the examples' },
    {
      type: 'p',
      text: 'A network with enough weights can memorise its training data, noise included. That is **overfitting**: the training loss keeps falling while the loss on held-out data turns and rises. In the live lab of this building, a network of 105 weights learned 40 noisy points by heart. Its training loss was 0.007 and its test loss 1.79. With a weight decay of 0.01 the same network reached 0.206 and 0.305.',
    },
    {
      type: 'table',
      head: ['Remedy', 'What it does', 'Cost'],
      rows: [
        ['More or augmented data', 'Makes memorising harder than understanding', 'Collecting, or finding changes that keep the label'],
        ['Early stopping', 'Keeps the weights from the best validation step', 'Almost none; needs a validation set'],
        ['Weight decay', 'Pulls every weight towards zero', 'Too much of it, and the network says nothing'],
        ['Dropout', 'Switches off random neurons during training', 'Slower training; must be off at prediction time'],
        ['A smaller network', 'Takes away the room to memorise', 'May be too small for the real pattern'],
      ],
    },
    { type: 'heading', text: 'What the curves are saying' },
    {
      type: 'table',
      head: ['You see', 'Likely cause', 'Look at first'],
      rows: [
        ['Loss flat at the level of guessing', 'No signal: equal weights, saturated activations, wrong scale', 'Gradient size per layer, mean and deviation of the inputs'],
        ['Loss jumps or becomes NaN', 'Learning rate too high, or a division by zero', 'The rate, clipping, the last batch before the jump'],
        ['Training loss falls, validation loss rises', 'Overfitting', 'Early stopping, more data, weight decay'],
        ['Both high and level', 'Network too small, or labels are noise', 'Can it memorise ten examples? Read twenty rows by hand'],
        ['Validation better than training', 'Dropout is active only in training, or examples leaked across the split', 'The split, before you celebrate'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Check the loss before the first step: `ln` of the number of classes, or something is off.',
        'Let the network memorise one small batch. If it cannot, there is a bug, and no setting will cure it.',
        'Look at the data the way the network receives it, after all preparation.',
        'Change one thing at a time, note the seed and the settings, and repeat close results with several seeds.',
      ],
    },
  ],
  check: [
    {
      question: 'A training set has 10,000 examples and the batch size is 64. How many steps are 5 epochs, if the last small batch is used as well?',
      options: ['157', '780', '785', '50,000'],
      answer: 2,
      explanation: '10,000 / 64 = 156.25, so an epoch has 157 steps, and five of them 785.',
    },
    {
      question: 'With plain SGD, a rate of 0.02 trains slowly but steadily and 0.03 diverges at once. Why can such a small change ruin everything?',
      options: [
        'The steepest direction has a limit of about 2 divided by its curvature, and beyond it every step overshoots by more than the last',
        'Rates above 0.02 are not allowed for SGD',
        'The batches become too small for the higher rate',
        'The network starts to overfit immediately',
      ],
      answer: 0,
      explanation: 'Below the limit the overshoot shrinks from step to step, above it it grows. The border is sharp, and one steep direction is enough.',
    },
    {
      question: 'Training loss 0.02 and falling, validation loss 0.9 and rising since step 3,000. What is the cheapest sensible reaction?',
      options: [
        'Raise the learning rate to leave the minimum',
        'Train longer until the validation loss follows',
        'Add layers, because the network is too weak',
        'Go back to the weights from around step 3,000, then think about more data or weight decay',
      ],
      answer: 3,
      explanation: 'The network has begun to memorise. The best weights were those with the lowest validation loss, so keeping checkpoints pays off. More layers would only give it more room to memorise.',
    },
    {
      question: 'Why do deep networks use residual connections?',
      options: [
        'They reduce the number of weights',
        'They give the gradient a path that is not multiplied by every layer on its way back',
        'They replace the activation functions',
        'They make sure that the loss cannot rise',
      ],
      answer: 1,
      explanation: 'The slope of `x + f(x)` contains a 1 that does not depend on f. So part of the signal reaches the early layers even where f passes on little.',
    },
    {
      question: 'A model was trained on standardised inputs. Which numbers should be used to standardise a new customer’s data in production?',
      options: [
        'The mean and deviation of the training set, stored with the model',
        'The mean and deviation of that day’s customers',
        'No standardising is needed once training is finished',
        'The mean and deviation of the test set',
      ],
      answer: 0,
      explanation: 'The weights only make sense for inputs on the scale they were trained with. Any other mean or deviation moves every input without an error message.',
    },
  ],
};
