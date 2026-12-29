import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A picture is a block of numbers' },
    {
      type: 'p',
      text: 'A colour photo of 224×224 pixels is three tables of brightness values, one each for red, green and blue: 224 × 224 × 3 = 150,528 numbers. Files store them as integers from 0 to 255. A network receives them scaled, for example to the range from 0 to 1, and then shifted and divided so that each colour has a mean near 0. Such a block of numbers is called a **tensor**. Its conventions matter: some libraries put the colour first and others last, some read blue before red. A model that gets the wrong order does not fail with an error. It answers, only worse.',
    },
    {
      type: 'p',
      text: 'The simplest network would connect every neuron to every pixel. With 1,000 neurons in the first layer that is already 150 million weights, and the network would not even know that two pixels are neighbours. It would have to learn a cup in the top left corner and a cup in the middle as two unrelated things. **Convolution** removes both problems with one idea: look at a small window only, and use the same weights at every place.',
    },
    { type: 'heading', text: 'Convolution, by hand' },
    {
      type: 'p',
      text: 'A **kernel** is a small table of weights, usually 3×3. It is laid on the picture, each weight is multiplied by the pixel below it, and the products are added up, together with a bias. The result is one number for this place. Then the kernel moves on by one pixel. All results together form a new picture, the **feature map**, which says where in the picture the pattern of the kernel occurs.',
    },
    {
      type: 'code',
      title: 'One position of a 3×3 kernel',
      code: `window             kernel            products
20   20   90       −1    0    1       −20    0    90
20   90   90       −2    0    2       −40    0   180
20   90   90       −1    0    1       −20    0    90

sum   = (90 + 180 + 90) − (20 + 40 + 20)       = 280
+ bias of −100                                 = 180
ReLU  = max(0, 180)                            = 180   "lighter on the right"

every pixel 50 brighter:  (140 + 280 + 140) − (70 + 140 + 70) = 280   no change
every pixel twice as bright:                                    560   twice as much`,
    },
    {
      type: 'p',
      text: 'The nine weights add up to 0, so a constant amount of extra light cancels out. Doubling the light still doubles the answer. In a trained network nobody chooses these weights: they start as random numbers and are learned by gradient descent, like all others. First layers typically end up with edges, colour contrasts and simple textures, and later layers combine them into corners, patterns and parts of objects.',
    },
    { type: 'heading', text: 'Size, padding and stride' },
    {
      type: 'p',
      text: 'Three numbers fix the size of a feature map. **Padding** adds a rim of zeros around the picture, so that the kernel can also be centred on the edge. **Stride** is the width of its steps. For a picture side `n`, a kernel side `k`, padding `p` and stride `s`, the map has `⌊(n + 2p − k) / s⌋ + 1` numbers along that side. A kernel always reaches through all channels of its input, so its number of weights is `k × k × channels + 1`.',
    },
    {
      type: 'code',
      title: 'A real first layer: 64 kernels, 7×7, stride 2, padding 3',
      code: `input            224 × 224 × 3
side             ⌊(224 + 6 − 7) / 2⌋ + 1 = ⌊111.5⌋ + 1 = 112
output           112 × 112 × 64

weights          64 × (7 × 7 × 3 + 1)           =           9,472
multiplications  112 × 112 × 64 × (7 × 7 × 3)   =     118,013,952

a dense layer with the same input and output:
weights          150,528 × 802,816              = 120,846,286,848`,
    },
    {
      type: 'p',
      text: 'Few weights do not mean little work: the same 9,472 numbers are used more than ten thousand times each. **Pooling** makes the maps smaller without any weights. Max pooling with 2×2 windows keeps the largest of four neighbours and halves each side. What it loses is the exact place. When the picture shifts by a pixel, the feature map shifts as well; this property of convolution is called **equivariance**. Pooling turns it into a limited tolerance: some of the pooled numbers stay as they were, others do not.',
    },
    { type: 'heading', text: 'A convolutional network in outline' },
    {
      type: 'p',
      text: 'Layers of this kind are stacked. Here is a small network for pictures of 32×32 pixels in colour and ten classes. The field of view is the part of the picture that a single number depends on.',
    },
    {
      type: 'table',
      head: ['Layer', 'Output', 'Learned numbers', 'Field of view'],
      rows: [
        ['Convolution 3×3, 16 kernels, padding 1', '32 × 32 × 16', '448', '3 × 3'],
        ['Convolution 3×3, 16 kernels, padding 1', '32 × 32 × 16', '2,320', '5 × 5'],
        ['Max pooling 2×2', '16 × 16 × 16', '0', '6 × 6'],
        ['Convolution 3×3, 32 kernels, padding 1', '16 × 16 × 32', '4,640', '10 × 10'],
        ['Convolution 3×3, 32 kernels, padding 1', '16 × 16 × 32', '9,248', '14 × 14'],
        ['Max pooling 2×2', '8 × 8 × 32', '0', '16 × 16'],
        ['Convolution 3×3, 64 kernels, padding 1', '8 × 8 × 64', '18,496', '24 × 24'],
        ['Mean over each map', '64', '0', 'whole picture'],
        ['Linear layer and softmax', '10', '650', 'whole picture'],
      ],
    },
    {
      type: 'p',
      text: 'The last column is the **receptive field**. A single 3×3 kernel cannot tell a long line from a short one, because it never sees more than three pixels of it. Depth widens the view, and each pooling step doubles the pace at which it widens. The whole network has 35,802 weights. Larger networks add two things that make great depth trainable: normalisation, which keeps the numbers of each layer in a steady range, and **residual connections**, which add the input of a block to its output, so that the gradient has a short way back. The Neuron Workshop shows what happens without them.',
    },
    { type: 'heading', text: 'Vision transformers: patches instead of windows' },
    {
      type: 'p',
      text: 'A **vision transformer** (ViT) cuts the picture into squares, for example 16×16 pixels, and treats each square like a token of a text. A picture of 224×224 gives 14 × 14 = 196 patches. Each holds 16 × 16 × 3 = 768 numbers, which one learned matrix turns into an embedding. A learned position is added, because attention alone does not know where a patch came from. From then on it is the transformer that LLM Core describes, except that patches may look at all others in both directions. The price of small patches is steep: with squares of 8×8 there are 784 tokens, four times as many, and attention compares about sixteen times as many pairs.',
    },
    {
      type: 'table',
      head: ['', 'Convolutional network', 'Vision transformer'],
      rows: [
        ['Built-in assumptions', 'neighbours belong together, and a pattern means the same everywhere', 'hardly any; the network learns from data what belongs together'],
        ['Field of view', 'grows from layer to layer', 'the whole picture from the first layer on'],
        ['Little training data', 'usually the better choice', 'needs pre-training or strong augmentation'],
        ['Larger pictures', 'work grows with the number of pixels', 'attention grows with the square of the number of patches'],
        ['Typical use', 'phones, cameras, real-time detection', 'large pre-trained encoders, models that combine pictures and text'],
      ],
    },
    { type: 'heading', text: 'Little data: augmentation and transfer learning' },
    {
      type: 'p',
      text: '**Augmentation** shows the network changed copies of its training pictures: shifted, cropped, mirrored, darker, noisier. Each change is a statement about the world: “this does not alter the answer”. If the statement is wrong, it does harm. A mirrored cat is a cat, but a mirrored arrow to the left is an arrow to the right, and a 6 turned upside down is a 9. Augment only the training pictures, never the test set, and choose the changes your users will really cause.',
    },
    {
      type: 'p',
      text: '**Transfer learning** starts from a network that was trained on millions of other pictures. Its early layers already know edges, textures and shapes. Remove its last layer, keep everything else fixed, and train a new linear layer on your own classes: a few hundred labelled pictures can be enough for a first result. If that levels off, unfreeze the upper layers and go on with a learning rate ten to a hundred times smaller. Prepare your pictures exactly as the original training did, with the same size, colour order, mean and spread. The Tuning Forge covers fine-tuning in depth.',
    },
    { type: 'heading', text: 'Where is it? Boxes and masks' },
    {
      type: 'p',
      text: '**Classification** gives one answer for the whole picture. **Detection** returns a list of boxes, each with a class and a confidence. **Segmentation** assigns a class to every pixel. To judge a box or a mask, you compare it with the one a person has drawn, by **intersection over union** (IoU): the shared area divided by the area that at least one of them covers.',
    },
    {
      type: 'code',
      title: 'IoU of two boxes, given as left, top, right, bottom',
      code: `drawn by a person    20  30  120  110     area 100 × 80 = 8,000
found by the model   50  50  140  130     area  90 × 80 = 7,200

shared part          50  50  120  110     area  70 × 60 = 4,200
union                8,000 + 7,200 − 4,200              = 11,000

IoU  = 4,200 / 11,000            = 0.38    a miss at the usual threshold of 0.5
Dice = 2 × 4,200 / 15,200        = 0.55    the other common score for masks`,
    },
    {
      type: 'p',
      text: 'A detector also has to decide how sure it wants to be before it reports a box. To judge it at all levels at once, sort its boxes by confidence and go down the list. In this example the test pictures contain three objects of one class, and the detector has proposed five boxes.',
    },
    {
      type: 'table',
      head: ['Confidence', 'IoU above 0.5?', 'Precision so far', 'Recall so far'],
      rows: [
        ['0.95', 'yes', '1 / 1 = 1.00', '1 / 3'],
        ['0.90', 'no', '1 / 2 = 0.50', '1 / 3'],
        ['0.80', 'yes', '2 / 3 = 0.67', '2 / 3'],
        ['0.60', 'yes', '3 / 4 = 0.75', '3 / 3'],
        ['0.50', 'no', '3 / 5 = 0.60', '3 / 3'],
      ],
    },
    {
      type: 'p',
      text: '**Precision** is the share of the boxes so far that are right, **recall** the share of the objects that have been found. For each level of recall, take the best precision reached at that recall or a higher one: 1.00, 0.75 and 0.75. Their mean, 0.83, is the **average precision** (AP) of this class. The **mAP** is its mean over all classes, and the COCO benchmark also averages over IoU thresholds from 0.50 to 0.95, which rewards tight boxes. Two mAP figures can only be compared if both say which thresholds they used. Detectors often propose the same object several times, so the best box is kept and others that overlap it strongly are removed (**non-maximum suppression**). Set that threshold too strictly and two people standing close together become one.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A classifier has no word for “none of these”',
      text: 'Softmax divides 100% among the classes it knows. Show a sign classifier a photo of your lunch and it will still name a sign, often with high confidence. Add a class for everything else, or reject answers below a threshold that you have measured on unsuitable pictures. The probability itself is often too high as well, so check it against the share of right answers before you let it decide anything.',
    },
    { type: 'heading', text: 'In practice' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Look at a hundred of your pictures before you train anything. Wrong labels, duplicates and strange backgrounds are easier to see than to debug.',
        'Split the data by source, not by picture. Ten photos of the same part, the same patient or the same afternoon belong on the same side of the split.',
        'Start from a pre-trained network with a new last layer, and note the result as your baseline.',
        'Write the preparation of a picture once, and use the same code in training, in the test and in service.',
        'Read the results by group: camera, light, size of the object, rare classes. A mean of 97% can hide a class that is never recognised.',
        'Collect the pictures that go wrong in service. They are the most valuable training data you will ever get.',
      ],
    },
  ],
  check: [
    {
      question: 'A layer with 32 kernels of 5×5, stride 1 and padding 2 receives an input of 64 × 64 × 16. What are its output and its number of weights, biases included?',
      options: ['60 × 60 × 32 and 12,832 weights', '64 × 64 × 32 and 832 weights', '64 × 64 × 32 and 12,832 weights', '64 × 64 × 512 and 12,800 weights'],
      answer: 2,
      explanation: 'Along each side there are (64 + 4 − 5) / 1 + 1 = 64 positions. Each kernel reaches through all 16 channels: 5 × 5 × 16 + 1 = 401 weights, times 32 kernels is 12,832. The figure 832 forgets the channels, and 60 forgets the padding.',
    },
    {
      question: 'Why does a convolutional layer need so many fewer weights than a dense layer with the same input and output?',
      options: [
        'It uses the same small set of weights at every position and connects each output only to a small window',
        'It stores its weights with fewer bits, because brightness values need little precision',
        'It leaves out the colours in the first step and adds them again in the last layer',
        'It computes only every second position, so half of the connections disappear',
      ],
      answer: 0,
      explanation: 'Small windows and shared weights are the two savings. They also carry an assumption that suits pictures: a pattern is worth finding wherever it is. Stride changes the number of outputs, not the number of weights.',
    },
    {
      question: 'You train a classifier for road signs with arrows to the left and to the right. Which augmentation is a mistake?',
      options: [
        'Making the pictures darker and lighter by up to a third',
        'Shifting the sign by a few pixels in any direction',
        'Adding a little noise, as a cheap camera would',
        'Mirroring half of the pictures from left to right without touching the labels',
      ],
      answer: 3,
      explanation: 'Mirroring turns one class into the other while the label stays, so the network is told that both arrows are the same. The other three imitate changes that really occur and leave the meaning alone.',
    },
    {
      question: 'Two boxes of 60 × 60 pixels overlap in an area of 40 × 60 pixels. What is their IoU?',
      options: ['0.33, because 2,400 / 7,200', '0.50, because 2,400 / 4,800', '0.67, because 2,400 / 3,600', '0.80, because 4,800 / 6,000'],
      answer: 1,
      explanation: 'The union is 3,600 + 3,600 − 2,400 = 4,800, so the IoU is 0.50. Dividing by the sum of both areas counts the shared part twice, and dividing by one box ignores the other.',
    },
    {
      question: 'A vision transformer works on 224 × 224 pixels with patches of 16 × 16. You switch to patches of 8 × 8 to catch small details. What happens to the cost of attention?',
      options: [
        'It doubles, because each side now has twice as many patches',
        'It stays the same, because the number of pixels does not change',
        'It falls to a quarter, because each patch holds a quarter of the pixels',
        'It grows about sixteen times: four times as many tokens, and every token is compared with every other',
      ],
      answer: 3,
      explanation: 'The number of patches rises from 196 to 784, and attention compares pairs, so the work grows with the square: 4² = 16. This is why models with fine patches or large pictures use windows, merge patches or pay in time and memory.',
    },
    {
      question: 'A network with a single 3×3 convolution followed by a maximum over the whole map cannot tell a line of 9 pixels from a line of 3. What does it lack?',
      options: [
        'More kernels in the same layer, so that several of them can vote',
        'A wider receptive field, from further layers or pooling, that sees more than three pixels of the line at once',
        'Padding, because the ends of the line are cut off at the rim',
        'More training pictures, so that the kernel learns what long lines look like',
      ],
      answer: 1,
      explanation: 'Every number of the map is computed from three pixels of the line, and the strongest of them is the same for both lines. No weights and no amount of data change that. A second layer that looks at several of these numbers together does.',
    },
  ],
};
