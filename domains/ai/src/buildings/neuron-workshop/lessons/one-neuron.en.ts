import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a neuron computes' },
    {
      type: 'p',
      text: 'A neuron in software is a small formula. It multiplies each input by a **weight**, adds the products and one more number, the **bias**, and passes the sum through an **activation function**. The weights say how much each input matters and in which direction, and the bias shifts the point at which the neuron starts to respond. Everything a network knows is stored in these numbers.',
    },
    {
      type: 'code',
      title: 'One neuron with two inputs, by hand',
      code: `inputs    x = [1, 2]
weights   w = [0.5, -0.25]      bias b = 0.1

sum       z = 0.5·1 + (-0.25)·2 + 0.1 = 0.1
output    p = sigmoid(0.1) = 1 / (1 + e^-0.1) = 0.525`,
    },
    {
      type: 'p',
      text: 'With a sigmoid at its end the neuron answers a yes-or-no question with a probability, here 52.5%. This is exactly **logistic regression**. Its border between yes and no is the line where `z = 0`, and one neuron can never draw anything else than a straight line, a plane, or the same thing in more dimensions.',
    },
    { type: 'heading', text: 'Why the activation has to bend' },
    {
      type: 'p',
      text: 'Put two layers after each other without an activation, and the second multiplies the result of the first: `W₂(W₁x) = (W₂W₁)x`. That is again a single layer. Only a function with a bend between the layers makes depth worth anything.',
    },
    {
      type: 'table',
      head: ['Activation', 'Formula', 'Steepest slope', 'Where it is used'],
      rows: [
        ['Sigmoid', '1 / (1 + e⁻ᶻ)', '0.25 at z = 0', 'Output for yes or no; rarely inside a network today'],
        ['Tanh', '(eᶻ − e⁻ᶻ) / (eᶻ + e⁻ᶻ)', '1 at z = 0', 'Small networks, recurrent networks'],
        ['ReLU', 'max(0, z)', '1 for every z > 0', 'The usual first choice in hidden layers'],
        ['GELU, SiLU', 'smooth relatives of ReLU', 'about 1', 'Transformers'],
      ],
    },
    {
      type: 'p',
      text: 'Neurons side by side form a **layer**, and layers one after another form a network. The hidden neurons each draw a line, and the output neuron combines them. That is how a network fences in a disc: three lines make a triangle, a few more make something nearly round. You will see this happen in the live lab of this building.',
    },
    {
      type: 'code',
      title: 'Counting the weights of a small network for images of 28 × 28 pixels',
      code: `784 inputs → 128 hidden neurons → 10 outputs

first layer    784 · 128 weights + 128 biases = 100,480
second layer   128 ·  10 weights +  10 biases =   1,290
                                               --------
                                                101,770 parameters`,
    },
    { type: 'heading', text: 'The loss turns “wrong” into a number' },
    {
      type: 'p',
      text: 'To improve, a network needs to know how wrong it is. For classes the usual measure is **cross-entropy**: minus the logarithm of the probability it gave to the right class. A confident mistake is punished far harder than a hesitant one.',
    },
    {
      type: 'table',
      head: ['Probability given to the right class', '0.99', '0.90', '0.50', '0.10', '0.01'],
      rows: [['Loss', '0.010', '0.105', '0.693', '2.303', '4.605']],
    },
    {
      type: 'p',
      text: 'The value 0.693 is worth remembering. It is the loss of a coin toss between two classes, so an untrained network should start near it. For ten classes the same guesswork costs `ln 10 = 2.303`.',
    },
    { type: 'heading', text: 'The gradient says which way is down' },
    {
      type: 'p',
      text: 'Training changes each weight a little so that the loss falls. The **gradient** of a weight tells how fast the loss grows when the weight grows. So the weight moves against its gradient, by an amount set by the **learning rate**. For a sigmoid with cross-entropy the slope with respect to `z` is remarkably simple: the prediction minus the truth, `p − y`. Everything before it follows from the chain rule.',
    },
    {
      type: 'code',
      title: 'One step for the neuron above, true class y = 1, learning rate 0.5',
      code: `loss           -ln(0.525)            =  0.644
slope at z     p - y = 0.525 - 1     = -0.475
gradients      w1: -0.475 · 1        = -0.475
               w2: -0.475 · 2        = -0.950
               b :                     -0.475

new values     w1 =  0.5  + 0.5·0.475 = 0.738
               w2 = -0.25 + 0.5·0.950 = 0.225
               b  =  0.1  + 0.5·0.475 = 0.338

check          z = 1.525,  p = 0.821,  loss = 0.197`,
    },
    {
      type: 'p',
      text: 'The weight of the second input moved twice as far, because that input was twice as large. This is also why inputs in wildly different units cause trouble: a column measured in thousands produces gradients in the thousands.',
    },
    { type: 'heading', text: 'Backpropagation: all gradients in one sweep' },
    {
      type: 'p',
      text: 'One could measure each gradient by nudging one weight and running the network again. With 101,770 parameters that would be 101,770 extra passes for a single step. **Backpropagation** gets all of them in one pass from the end to the beginning. Each layer receives the error of the layer behind it, multiplies it by its own weights and by the slope of its activation, and hands the result on. Forward and backward together cost only a small multiple of the forward pass, whatever the number of weights.',
    },
    {
      type: 'list',
      items: [
        'The forward pass has to keep the output of every layer, because the backward pass needs it. That is why training takes far more memory than running a finished model.',
        'The slopes along the way are multiplied. Many slopes below 1 make the signal fade, many large weights make it explode.',
        'The nudging method is still useful as a test. If your own backward pass disagrees with it on a tiny network, the backward pass is wrong.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What frameworks do for you',
      text: 'Libraries such as PyTorch record every operation of the forward pass and derive the backward pass from the record. You write the forward pass and the loss. You still need this lesson to understand a loss that does not move.',
    },
  ],
  check: [
    {
      question: 'A network has two hidden layers, and somebody removed all activation functions between them. What can it still learn?',
      options: [
        'The same as before, only more slowly',
        'Only what a single layer could learn, because the matrices multiply into one',
        'Nothing at all, because every gradient becomes zero',
        'Curved borders, as long as the layers are wide enough',
      ],
      answer: 1,
      explanation: 'Linear steps after each other are one linear step. The gradients are fine and training runs, but the border stays a straight line however wide the layers are.',
    },
    {
      question: 'A classifier for two classes starts training with a loss of 4.6 on balanced data. What does that tell you?',
      options: [
        'It is confidently wrong from the start, so something about the starting weights or the scale of the inputs is off',
        'This is the normal starting point for two classes',
        'The learning rate is too small',
        'The network already gives the right class a probability of 99%',
      ],
      answer: 0,
      explanation: 'An unbiased start is near 0.693. A loss of 4.6 means the right class typically gets about 1%, so the outputs are already extreme before anything has been learned.',
    },
    {
      question: 'In a neuron with a sigmoid and cross-entropy, p = 0.8 and the true class is 0. The input x₁ is 3. What is the gradient of w₁?',
      options: ['−0.6', '0.8', '0.48', '2.4'],
      answer: 3,
      explanation: 'The slope at z is p − y = 0.8, and the gradient of a weight is that slope times its input: 0.8 · 3 = 2.4. The weight will be reduced, which is right, because the answer was too high.',
    },
    {
      question: 'Why does training need much more memory than running the finished network?',
      options: [
        'The weights are stored once per training example',
        'The loss has to be stored for every weight',
        'The outputs of all layers are kept until the backward pass has used them, and the optimizer keeps numbers of its own',
        'The gradients are computed one weight at a time',
      ],
      answer: 2,
      explanation: 'The backward pass multiplies the error by what each layer received, so these values must wait in memory for the whole batch. Gradients and optimizer state add several copies of the weights.',
    },
    {
      question: 'How many parameters does a layer have that takes 20 inputs and has 5 neurons with biases?',
      options: ['100', '105', '120', '125'],
      answer: 1,
      explanation: 'Each neuron has 20 weights and one bias: 5 · 21 = 105.',
    },
  ],
};
