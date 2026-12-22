/**
 * Four short original courses for the demo School, in the school.course/v2
 * format. The Shakespeare quotations are from the public-domain plays and
 * sonnets; everything else was written for the demo. No learner is named here.
 *
 * Every question has one answer and four decoys, the shape the `upper-5`
 * worksheet profile prints.
 */
const PASS_PERCENT = 80;
const WRITTEN = 'Written for the demo household';

// Each question: prompt | answer | four decoys | where it comes from | why
const SHAKESPEARE = [
  ['The Globe', 'Describe how plays were staged in London around 1600', `
Which river did playgoers cross to reach the Globe? | The Thames | The Severn | The Avon | The Mersey | The Trent | Background, the playhouse | The Globe stood on the south bank of the Thames, across the river from the city.
What were the people who stood in the yard called? | Groundlings | Gallants | Prompters | Apprentices | Sharers | Background, the audience | Groundlings paid a penny to stand in the open yard around the stage.
What lit an afternoon performance at the Globe? | Daylight | Gas lamps | Torches | Candles | Footlights | Background, the playhouse | The yard was open to the sky, so plays were given in the afternoon.
Who played the women's parts? | Boy actors | Court ladies | Masked men | Hired singers | Older players | Background, the company | Women did not act on the public stage in England until 1660.
In which town was Shakespeare born? | Stratford | Coventry | Warwick | Oxford | Windsor | Background, the author | He was baptized at Stratford-upon-Avon in April 1564.`],
  ['Iambic pentameter', 'Hear and count the beats in a line of blank verse', `
How many beats are in a line of iambic pentameter? | Five | Three | Four | Six | Eight | Background, verse | Pentameter comes from the Greek word for five.
How many syllables does a regular line have? | Ten | Six | Eight | Nine | Twelve | Background, verse | Five feet of two syllables make ten.
What is the pattern of one iamb? | Weak, then strong | Strong, then weak | Weak, weak, strong | Strong, weak, weak | Strong, then strong | Background, verse | An iamb rises, like the word "today".
Blank verse has a steady beat but lacks what? | Rhyme | Meter | Images | Stress | Pauses | Background, verse | Blank verse is unrhymed iambic pentameter.
Which kind of character most often speaks in prose? | Servants and clowns | Kings and queens | Gods and spirits | Dukes and generals | Princes and lovers | Background, prose | Comic and lower-ranked characters often speak prose while nobles speak verse.`],
  ['Romeo and Juliet: the quarrel', 'Name the two houses and explain what the Prologue promises', `
In which city is the play set? | Verona | Venice | Padua | Milan | Mantua | Romeo and Juliet, Prologue | The Prologue says: "In fair Verona, where we lay our scene".
Which family does Juliet belong to? | The Capulets | The Montagues | The Escaluses | The Lancasters | The Gonzagos | Romeo and Juliet, Act 1 | Juliet is a Capulet and Romeo is a Montague.
What does the Prologue call the lovers? | Star-cross'd | Light-winged | True-hearted | Moon-struck | Love-worn | Romeo and Juliet, Prologue | "A pair of star-cross'd lovers take their life".
What form does the Prologue take? | A sonnet | A ballad | A riddle | A letter | A hymn | Romeo and Juliet, Prologue | Its fourteen rhymed lines make a sonnet.
Where do the lovers first meet? | At a feast | In a market | At a chapel | In a garden | On a bridge | Romeo and Juliet, Act 1, Scene 5 | Romeo goes masked to the Capulet feast.`],
  ['Romeo and Juliet: the balcony', 'Read the balcony scene for its images', `
"But, soft! what light through yonder window breaks?" Who speaks? | Romeo | Tybalt | Mercutio | Paris | Benvolio | Romeo and Juliet, Act 2, Scene 2 | Romeo speaks as Juliet appears above.
"It is the east, and Juliet is the ..." what? | Sun | Moon | Star | Dawn | Rose | Romeo and Juliet, Act 2, Scene 2 | Romeo compares her to the rising sun.
In "wherefore art thou Romeo?", what does wherefore mean? | Why | Who | When | How | Where | Romeo and Juliet, Act 2, Scene 2 | She asks why he has to be a Montague.
Which flower does Juliet use to argue that names do not matter? | A rose | A lily | A daisy | A violet | A poppy | Romeo and Juliet, Act 2, Scene 2 | "That which we call a rose / By any other name would smell as sweet".
Which phrase describes "Parting is such sweet sorrow"? | An oxymoron | A simile | A riddle | An allusion | A refrain | Romeo and Juliet, Act 2, Scene 2 | An oxymoron sets two opposite words side by side.`],
  ['A Midsummer Night\'s Dream: the wood', 'Follow the three groups who meet in the wood', `
Which city lies beside the wood? | Athens | Sparta | Corinth | Thebes | Troy | A Midsummer Night's Dream, Act 1 | The lovers flee from Athens and its law.
Who is the king of the fairies? | Oberon | Theseus | Lysander | Demetrius | Philostrate | A Midsummer Night's Dream, Act 2 | Oberon rules the fairies with his queen, Titania.
What is Puck's other name? | Robin Goodfellow | Peter Quince | Nick Bottom | Tom Snout | Francis Flute | A Midsummer Night's Dream, Act 2 | A fairy calls him "that shrewd and knavish sprite / Call'd Robin Goodfellow".
What is Bottom's trade? | Weaver | Tailor | Joiner | Tinker | Carpenter | A Midsummer Night's Dream, Act 1, Scene 2 | He is Nick Bottom, the weaver.
"The course of true love never did run ..." what? | Smooth | Clear | Swift | Straight | Gently | A Midsummer Night's Dream, Act 1, Scene 1 | Lysander says this to Hermia.`],
  ['A Midsummer Night\'s Dream: the spell', 'Trace what the magic flower does and how it is undone', `
What does Puck give Bottom in place of his own head? | An ass's head | A lion's head | A stag's head | A wolf's head | A bear's head | A Midsummer Night's Dream, Act 3, Scene 1 | Puck's trick sends the other actors running.
Who falls in love with Bottom under the spell? | Titania | Hermia | Helena | Hippolyta | Thisbe | A Midsummer Night's Dream, Act 3, Scene 1 | The juice makes Titania love the first creature she sees.
On which part of the body is the juice placed? | The eyelids | The lips | The hands | The brow | The heart | A Midsummer Night's Dream, Act 2, Scene 1 | Oberon says the juice must be laid "on sleeping eye-lids".
Who says "Lord, what fools these mortals be!"? | Puck | Bottom | Oberon | Theseus | Egeus | A Midsummer Night's Dream, Act 3, Scene 2 | Puck enjoys the muddle he has caused.
What do the workmen perform at the wedding? | Pyramus and Thisbe | Venus and Adonis | Hero and Leander | Dido and Aeneas | Orpheus in Thrace | A Midsummer Night's Dream, Act 5 | Their sad play turns out very funny.`],
  ['Julius Caesar: the plot', 'Explain why the conspirators act and how Brutus is persuaded', `
What day does the soothsayer warn of? | The ides of March | The kalends of May | The feast of Mars | The first of June | The eve of April | Julius Caesar, Act 1, Scene 2 | "Beware the ides of March." The ides fell on the fifteenth.
Who first works to win Brutus to the plot? | Cassius | Antony | Cicero | Octavius | Lepidus | Julius Caesar, Act 1, Scene 2 | Cassius flatters Brutus and forges letters to him.
Caesar distrusts Cassius for having what kind of look? | Lean and hungry | Proud and angry | Pale and sickly | Sly and smiling | Cold and weary | Julius Caesar, Act 1, Scene 2 | "Yond Cassius has a lean and hungry look".
What is Caesar said to have refused three times? | A crown | A sword | A throne | A letter | A chariot | Julius Caesar, Act 1, Scene 2 | Casca reports that Antony offered it and Caesar put it by.
"Et tu, Brute?" is in which language? | Latin | Greek | French | Italian | Spanish | Julius Caesar, Act 3, Scene 1 | It means "And you, Brutus?"`],
  ['Julius Caesar: the speeches', 'Compare the two funeral speeches', `
"Friends, Romans, countrymen, lend me your ..." what? | Ears | Hands | Swords | Hearts | Voices | Julius Caesar, Act 3, Scene 2 | Antony is asking the crowd to listen.
Who gives that speech? | Antony | Brutus | Cassius | Casca | Cinna | Julius Caesar, Act 3, Scene 2 | Mark Antony speaks after Brutus.
What word does Antony keep using about Brutus? | Honourable | Dangerous | Ungrateful | Ambitious | Unfortunate | Julius Caesar, Act 3, Scene 2 | Each time he repeats it, it sounds less true.
What fault did Brutus say Caesar had? | Ambition | Cowardice | Idleness | Jealousy | Greed | Julius Caesar, Act 3, Scene 2 | "As he was ambitious, I slew him."
What does Antony read to stir the crowd? | Caesar's will | Caesar's diary | A new law | A battle map | A love letter | Julius Caesar, Act 3, Scene 2 | The will leaves money to every citizen.`],
  ['Hamlet: the ghost', 'Explain what the ghost asks and why Hamlet waits', `
In which country is the play set? | Denmark | Norway | Sweden | Poland | Scotland | Hamlet, Act 1 | Hamlet is Prince of Denmark.
Whose ghost walks the castle wall? | Hamlet's father | Hamlet's uncle | Ophelia's father | Horatio's brother | Yorick's master | Hamlet, Act 1 | The dead king wears the armor he fought in.
What is the castle called? | Elsinore | Dunsinane | Inverness | Belmont | Kenilworth | Hamlet, Act 1, Scene 1 | The play opens on a platform before the castle at Elsinore.
"Something is ... in the state of Denmark." Which word is missing? | Rotten | Broken | Hidden | Missing | Wicked | Hamlet, Act 1, Scene 4 | Marcellus says this after the ghost beckons.
Who is the new king? | Claudius | Polonius | Laertes | Fortinbras | Osric | Hamlet, Act 1, Scene 2 | Claudius is the brother of the dead king.`],
  ['Hamlet: the soliloquy', 'Paraphrase the opening of a soliloquy', `
What is a soliloquy? | A speech made alone | A song for a chorus | A quarrel in verse | A letter read aloud | A joke for the crowd | Background, stage terms | A character speaks thoughts aloud with nobody meant to hear.
"To be, or not to be: that is the ..." what? | Question | Reason | Answer | Problem | Matter | Hamlet, Act 3, Scene 1 | It is the opening line of his best-known speech.
"The slings and arrows of outrageous ..." what? | Fortune | Nature | Battle | Enemies | Tyrants | Hamlet, Act 3, Scene 1 | Bad luck is pictured as an attacking army.
How does Hamlet test the king's guilt? | With a play | With a duel | With a feast | With a trial | With a riddle | Hamlet, Act 2, Scene 2 | "The play's the thing / Wherein I'll catch the conscience of the king."
Whose skull does Hamlet hold in the graveyard? | Yorick's | Polonius's | Laertes's | Horatio's | Gonzago's | Hamlet, Act 5, Scene 1 | Yorick was the king's jester.`],
  ['Macbeth: the prophecy', 'Show how the witches\' words set the plot moving', `
How many witches meet Macbeth on the heath? | Three | Two | Four | Five | Seven | Macbeth, Act 1 | They call themselves the weird sisters.
"Double, double, toil and ..." what? | Trouble | Bubble | Thunder | Rubble | Sorrow | Macbeth, Act 4, Scene 1 | The next line is "Fire burn, and cauldron bubble."
In which country is the play set? | Scotland | Ireland | Denmark | Wales | France | Macbeth, Act 1 | Macbeth is a Scottish lord, the Thane of Glamis.
What do the witches say Macbeth will become? | King | Duke | Priest | Bishop | Judge | Macbeth, Act 1, Scene 3 | "All hail, Macbeth, that shalt be king hereafter!"
Who hears the prophecy with Macbeth? | Banquo | Macduff | Malcolm | Duncan | Lennox | Macbeth, Act 1, Scene 3 | Banquo is told his children will be kings.`],
  ['Macbeth: the fall', 'Track guilt through its images', `
What does Macbeth see in the air before the murder? | A dagger | A crown | A raven | A candle | A serpent | Macbeth, Act 2, Scene 1 | "Is this a dagger which I see before me".
What does Lady Macbeth try to wash away? | A spot | A tear | A name | A stain of wine | A line of ink | Macbeth, Act 5, Scene 1 | "Out, damned spot!" she says while sleepwalking.
Which wood seems to walk to the castle? | Birnam | Arden | Windsor | Sherwood | Dean | Macbeth, Act 5 | Soldiers carry its branches to hide their number.
"Out, out, brief ..." what? | Candle | Shadow | Moment | Player | Dream | Macbeth, Act 5, Scene 5 | Life is compared to a small flame.
Who defeats Macbeth at the end? | Macduff | Banquo | Malcolm | Siward | Fleance | Macbeth, Act 5, Scene 8 | Macduff brings in Macbeth's head.`],
  ['The Tempest', 'Describe Prospero\'s island and what he gives up', `
What was Prospero before his exile? | Duke of Milan | King of Naples | Lord of Padua | Prince of Tyre | Count of Paris | The Tempest, Act 1, Scene 2 | His brother took his place while he studied.
Who is Prospero's daughter? | Miranda | Viola | Portia | Cordelia | Rosalind | The Tempest, Act 1, Scene 2 | She has lived on the island since she was very small.
Which spirit serves Prospero? | Ariel | Puck | Caliban | Trinculo | Sycorax | The Tempest, Act 1, Scene 2 | Ariel raises the storm and is promised freedom.
"We are such stuff as ... are made on." Which word is missing? | Dreams | Clouds | Waves | Songs | Stars | The Tempest, Act 4, Scene 1 | Prospero says it as his masque vanishes.
What does Prospero promise to drown? | His book | His ship | His crown | His harp | His ring | The Tempest, Act 5, Scene 1 | "Deeper than did ever plummet sound / I'll drown my book."`],
  ['Sonnet 18', 'Mark the parts of an English sonnet', `
"Shall I compare thee to a summer's ..." what? | Day | Rose | Song | Breeze | Dream | Sonnet 18, line 1 | The poem then lists what is wrong with summer.
How many lines does a sonnet have? | Fourteen | Ten | Twelve | Sixteen | Twenty | Background, the sonnet | English sonnets have three quatrains and a couplet.
What are the last two rhymed lines called? | A couplet | A quatrain | A stanza | A refrain | An octave | Background, the sonnet | A couplet is a pair of lines that rhyme.
What shakes "the darling buds of May"? | Rough winds | Cold rains | Late frosts | Bright bees | Small birds | Sonnet 18, line 3 | "Rough winds do shake the darling buds of May".
What does the poem say will keep the friend alive? | The poem itself | The summer sun | A painted face | A marble tomb | A family name | Sonnet 18, lines 13 and 14 | "So long lives this, and this gives life to thee."`],
];

const BOTANY = [
  ['Parts of a plant', 'Name the main parts of a flowering plant and what each does', `
Which part takes in most of a plant's water? | Roots | Petals | Leaves | Seeds | Buds | Lesson 1, parts | Roots draw water and minerals from the soil.
Which part makes most of a plant's food? | Leaves | Roots | Petals | Bark | Seeds | Lesson 1, parts | Leaves catch the light that food-making needs.
Which part holds the leaves up to the light? | Stem | Root | Fruit | Sepal | Seed | Lesson 1, parts | The stem supports the plant and carries water and sugar.
Which part of the plant makes seeds? | Flower | Stem | Leaf | Root | Bark | Lesson 1, parts | Seeds form inside the flower after pollination.
A carrot is which part of the plant? | A root | A stem | A fruit | A seed | A leaf | Lesson 1, kitchen garden | The carrot stores food underground in its root.`],
  ['Seeds', 'Label a bean seed and say what it needs to sprout', `
What is the outer skin of a seed called? | Seed coat | Leaf sheath | Bud scale | Root cap | Nut shell | Lesson 2, the bean | The seed coat protects the young plant.
What is the tiny plant inside a seed called? | Embryo | Pollen | Ovule | Spore | Stigma | Lesson 2, the bean | The embryo has a root, a shoot and one or two seed leaves.
What are a bean's seed leaves called? | Cotyledons | Chloroplasts | Filaments | Tendrils | Stomata | Lesson 2, the bean | Beans have two cotyledons full of stored food.
What must a dry bean take in before it sprouts? | Water | Soil | Shade | Salt | Pollen | Lesson 2, sprouting | Water swells the seed and wakes the embryo.
Which part comes out of the seed first? | The root | The leaf | The flower | The bud | The fruit | Lesson 2, sprouting | The young root anchors the plant and finds water.`],
  ['Roots', 'Compare taproots with fibrous roots', `
What do we call one thick main root? | A taproot | A bulb | A runner | A stolon | A tuber | Lesson 3, two kinds | Dandelions and carrots have taproots.
Which plant has a fibrous root system? | Grass | Carrot | Radish | Dandelion | Parsnip | Lesson 3, two kinds | Grass has many thin roots of about equal size.
What increases the surface that takes in water? | Root hairs | Leaf veins | Bud scales | Bark ridges | Seed coats | Lesson 3, under a lens | Root hairs are thin outgrowths of single cells.
What protects the growing tip of a root? | The root cap | The leaf bud | The seed coat | The bark layer | The petal ring | Lesson 3, under a lens | The cap is pushed through soil and is steadily replaced.
Besides taking in water, what do roots do? | Anchor the plant | Attract the bees | Make the pollen | Catch the light | Ripen the fruit | Lesson 3, jobs | Roots hold the plant in place and may store food.`],
  ['Stems', 'Explain how water and sugar travel in a stem', `
Which tissue carries water up from the roots? | Xylem | Phloem | Pith | Cuticle | Cork | Lesson 4, transport | Xylem forms long tubes from root to leaf.
Which tissue carries sugar around the plant? | Phloem | Xylem | Cuticle | Pith | Bark | Lesson 4, transport | Phloem moves sugar from leaves to wherever it is needed.
A celery stalk in red water turns red. What does it show? | Water rising | Sugar sinking | Roots growing | Leaves dying | Light bending | Lesson 4, try it | The colored water climbs through the xylem.
What does one ring in a tree trunk usually mark? | One year | One week | One month | One storm | One branch | Lesson 4, trees | Spring wood is paler and summer wood darker, which makes a ring.
A potato is a swollen piece of what? | Stem | Root | Leaf | Fruit | Flower | Lesson 4, kitchen garden | Its eyes are buds, and only stems carry buds in that way.`],
  ['Leaves', 'Describe how a leaf is built to catch light', `
What is the flat part of a leaf called? | Blade | Stalk | Margin | Sheath | Node | Lesson 5, the leaf | The blade spreads out to face the light.
What is a leaf's stalk called? | Petiole | Pistil | Petal | Stipule | Anther | Lesson 5, the leaf | The petiole joins the blade to the stem.
What are the tiny openings in a leaf called? | Stomata | Lenticels | Nectaries | Follicles | Vacuoles | Lesson 5, under a lens | Gases and water vapor pass through the stomata.
What do the veins of a leaf carry? | Water and sugar | Pollen and seeds | Soil and sand | Light and heat | Bark and cork | Lesson 5, the leaf | Veins are bundles of xylem and phloem.
What is a leaf made of several leaflets called? | Compound | Simple | Lobed | Toothed | Smooth | Lesson 5, shapes | Clover and ash have compound leaves.`],
  ['Making food from light', 'State what goes into photosynthesis and what comes out', `
Which gas do leaves take in to make sugar? | Carbon dioxide | Pure hydrogen | Pure nitrogen | Water vapor | Common helium | Lesson 6, going in | Carbon dioxide enters through the stomata.
Which gas do leaves give off while making sugar? | Oxygen | Helium | Nitrogen | Hydrogen | Methane | Lesson 6, coming out | The oxygen comes from the water that was split.
What makes leaves green? | Chlorophyll | Cellulose | Carotene | Cork | Nectar | Lesson 6, the pigment | Chlorophyll absorbs red and blue light and reflects green.
What gives the plant the energy to make sugar? | Sunlight | Soil | Wind | Rain | Shade | Lesson 6, going in | Light energy is stored in the sugar.
What are the parts of a cell that make sugar called? | Chloroplasts | Cotyledons | Vacuoles | Root hairs | Seed coats | Lesson 6, under a lens | Chloroplasts hold the chlorophyll.`],
  ['Flowers', 'Label the parts of a flower', `
Which part of the flower makes pollen? | Anther | Ovary | Stigma | Sepal | Petal | Lesson 7, the stamen | The anther sits at the top of the stamen.
Which part receives pollen? | Stigma | Anther | Sepal | Petal | Filament | Lesson 7, the pistil | The stigma is often sticky.
Which part becomes the fruit? | Ovary | Petal | Sepal | Anther | Stigma | Lesson 7, the pistil | The ovary holds the ovules that become seeds.
What covers and protects the flower bud? | Sepals | Petals | Anthers | Styles | Ovules | Lesson 7, the bud | Sepals are often green and leaflike.
What do bright petals mostly do? | Draw pollinators | Store the water | Hold the roots | Make the seeds | Carry the sugar | Lesson 7, petals | Color, scent and nectar guide visitors to the pollen.`],
  ['Pollination', 'Match flowers with the visitors or winds that pollinate them', `
What is pollination? | Moving pollen to a stigma | Turning seeds into fruit | Taking water up a stem | Dropping leaves in fall | Growing roots from bulbs | Lesson 8, the word | Pollen travels from an anther to a stigma.
What sweet liquid do many flowers offer? | Nectar | Sap | Resin | Dew | Latex | Lesson 8, visitors | Bees turn nectar into honey.
Which plant is pollinated by wind? | Corn | Rose | Clover | Snapdragon | Foxglove | Lesson 8, wind | Corn tassels shed light pollen into the air.
A white flower that opens at night most likely draws what? | Moths | Bees | Wasps | Flies | Ants | Lesson 8, visitors | Pale color and scent help moths find it in the dark.
Wind-pollinated flowers are often what? | Small and plain | Large and bright | Sweet and sticky | Red and tubular | Blue and striped | Lesson 8, wind | They have no visitor to attract.`],
  ['Fruits', 'Decide what counts as a fruit to a botanist', `
To a botanist, what is a fruit? | A ripened ovary | A swollen root | A fleshy leaf | A sweet stem | A dried petal | Lesson 9, the word | The fruit forms from the ovary and holds the seeds.
Which kitchen vegetable is a fruit to a botanist? | Tomato | Carrot | Celery | Lettuce | Potato | Lesson 9, kitchen garden | A tomato grows from the ovary and holds seeds.
A peach has one hard stone. What kind of fruit is it? | A drupe | A pome | A berry | A legume | A grain | Lesson 9, kinds | Cherries, plums and olives are drupes too.
Apples and pears are what kind of fruit? | Pomes | Drupes | Berries | Legumes | Grains | Lesson 9, kinds | The seeds of a pome sit in a papery core.
A pea pod is what kind of fruit? | A legume | A pome | A drupe | A samara | A berry | Lesson 9, kinds | A legume splits along two seams.`],
  ['How seeds travel', 'Predict how a seed travels from its shape', `
How do dandelion seeds travel? | By wind | By water | By animals | By bursting | By gravity | Lesson 10, wind | Each seed hangs from a tuft of fine hairs.
How does a coconut reach a new island? | By floating | By gliding | By sticking | By bursting | By rolling | Lesson 10, water | Its husk traps air and keeps it afloat.
A burr catches on a dog's coat. How does it travel? | By animals | By water | By wind | By gravity | By bursting | Lesson 10, animals | Tiny hooks hold on to fur and socks.
Which seed spins as it falls? | Maple | Acorn | Bean | Peach | Coconut | Lesson 10, wind | A maple key has a wing that slows its fall.
Why does it help a seed to travel far? | Less crowding | Colder soil | Darker shade | Larger petals | Fewer roots | Lesson 10, why | A seed below its parent competes with it for light and water.`],
  ['Trees in winter', 'Tell evergreen from deciduous trees', `
What are trees that drop their leaves each year called? | Deciduous | Evergreen | Perennial | Coniferous | Carnivorous | Lesson 11, the words | Oaks, maples and birches are deciduous.
Which tree is an evergreen? | Pine | Maple | Birch | Elm | Oak | Lesson 11, conifers | Pines keep needles all year and replace them a few at a time.
Why do narrow needles suit dry winters? | They lose less water | They make more nectar | They hold more pollen | They catch more snow | They grow more roots | Lesson 11, conifers | A small waxy surface keeps water in.
Which color was in the leaf all summer, hidden by green? | Yellow | Purple | White | Black | Blue | Lesson 11, autumn color | Carotenoids show once the chlorophyll breaks down.
In what do conifers carry their seeds? | Cones | Pods | Berries | Catkins | Capsules | Lesson 11, conifers | The word conifer means cone-bearer.`],
  ['Ferns and mosses', 'Say how plants without flowers reproduce', `
What do ferns make instead of seeds? | Spores | Bulbs | Fruits | Pollen | Grains | Lesson 12, ferns | Spores often form in brown dots under the frond.
What is a fern leaf called? | Frond | Needle | Blade | Bract | Tendril | Lesson 12, ferns | A young frond unrolls from a curled fiddlehead.
What do mosses lack? | True roots | Green cells | Tiny leaves | Living cells | All spores | Lesson 12, mosses | Threads called rhizoids hold them in place.
Where are you most likely to find moss? | Damp shade | Dry sand | Hot roofs | Salt water | Bright desert | Lesson 12, mosses | Mosses need a film of water to reproduce.
How tall do most mosses grow? | A few centimeters | About one meter | Around two meters | Nearly five meters | Over ten meters | Lesson 12, mosses | Without water-carrying tubes they stay short.`],
  ['Plants that defend themselves', 'Give examples of plant defenses', `
What makes a nettle sting? | Hollow hairs | Sharp thorns | Bitter sap | Hard bark | Thick wax | Lesson 13, defenses | The hairs break and release an irritating fluid.
A rose's sharp points protect it from what? | Grazing animals | Heavy rain | Strong sun | Cold wind | Dry soil | Lesson 13, defenses | They also help the stem to climb.
Why does a cactus have spines in place of broad leaves? | To save water | To make pollen | To catch flies | To store salt | To grow taller | Lesson 13, deserts | Spines lose little water and keep thirsty animals away.
Why does a sundew trap insects? | For nitrogen | For oxygen | For sunlight | For shelter | For pollen | Lesson 13, bogs | Bog soil is poor in the minerals plants need.
What does a waxy leaf surface do? | Holds water in | Lets insects in | Makes seeds grow | Turns light green | Draws bees closer | Lesson 13, deserts | The wax is called the cuticle.`],
  ['A field notebook', 'Record a plant so that someone else could identify it', `
What should every field note begin with? | Date and place | Price and size | Poem and title | Color and taste | Name and age | Lesson 14, the page | A note without them cannot be compared with others.
Why draw a leaf beside a ruler? | To show its size | To show its smell | To show its color | To show its age | To show its taste | Lesson 14, drawing | A scale makes the drawing useful to someone else.
Two leaves at one point on a stem are arranged how? | Opposite | Alternate | Whorled | Basal | Spiral | Lesson 14, leaf order | Leaf arrangement is one of the first things to check.
In a scientific name, what does the first word give? | The genus | The family | The finder | The country | The season | Lesson 14, names | In Quercus alba, Quercus is the genus of oaks.
What should you never do with an unknown berry? | Eat it | Draw it | Count it | Measure it | Describe it | Lesson 14, safety | Many poisonous berries look like safe ones.`],
];

// Five French phrases to a lesson; each phrase's decoys are the other four.
const FRENCH = [
  ['Greetings', 'bonjour=hello|au revoir=goodbye|bonsoir=good evening|à demain=see you tomorrow|bonne nuit=good night'],
  ['Good manners', 'merci=thank you|s\'il vous plaît=please|pardon=excuse me|de rien=you\'re welcome|je suis désolée=I am sorry'],
  ['At the table', 'du pain=some bread|du beurre=some butter|du fromage=some cheese|de l\'eau=some water|du sel=some salt'],
  ['Family', 'la mère=the mother|le père=the father|la sœur=the sister|le frère=the brother|la tante=the aunt'],
  ['The house', 'la cuisine=the kitchen|le jardin=the garden|la porte=the door|la fenêtre=the window|l\'escalier=the stairs'],
  ['Counting', 'trois=three|sept=seven|onze=eleven|quinze=fifteen|vingt=twenty'],
  ['Days of the week', 'lundi=Monday|mardi=Tuesday|jeudi=Thursday|samedi=Saturday|dimanche=Sunday'],
  ['Weather', 'il pleut=it is raining|il neige=it is snowing|il fait froid=it is cold|il fait chaud=it is hot|il y a du vent=it is windy'],
  ['Colors', 'rouge=red|bleu=blue|vert=green|jaune=yellow|noir=black'],
  ['In town', 'la boulangerie=the bakery|la gare=the train station|l\'école=the school|la bibliothèque=the library|le marché=the market'],
  ['Finding the way', 'à gauche=to the left|à droite=to the right|tout droit=straight ahead|près d\'ici=near here|loin d\'ici=far from here'],
  ['Feelings', 'j\'ai faim=I am hungry|j\'ai soif=I am thirsty|j\'ai froid=I am cold|j\'ai peur=I am afraid|j\'ai sommeil=I am sleepy'],
  ['Asking questions', 'où est-ce ?=where is it?|qui est-ce ?=who is it?|quand ?=when?|pourquoi ?=why?|combien ?=how much?'],
  ['Reading and writing', 'un livre=a book|une lettre=a letter|un stylo=a pen|un journal=a newspaper|une histoire=a story'],
];

const partId = index => `part-${index + 1}`;
const slug = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function authoredItems(block) {
  return block.trim().split('\n').map((line) => {
    const [prompt, answer, a, b, c, d, where, why] = line.split(' | ').map(part => part.trim());
    return { prompt, answer, decoys: [a, b, c, d], where, why };
  });
}

function frenchItems(title, phrases) {
  const pairs = phrases.split('|').map(pair => pair.split('='));
  return pairs.map(([french, english]) => ({
    prompt: `What does "${french}" mean?`, answer: english,
    decoys: pairs.map(pair => pair[1]).filter(value => value !== english),
    where: `Phrase list, ${title}`, why: `"${french}" means "${english}".`,
  }));
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const simplest = (n, d) => { const g = gcd(n, d); return d / g === 1 ? String(n / g) : `${n / g}/${d / g}`; };
/** The first four usable wrong answers, all different from the answer and each other. */
const wrong = (answer, choices) => [...new Set(choices)].filter(value => value !== answer && !/\b0\b|-|NaN/.test(value)).slice(0, 4);

const FRACTION_KINDS = [
  ['Naming fractions', 'Name the shaded part of a whole', (k) => {
    const d = k + 5, n = k % 3 + 2;
    return [`A bar is cut into ${d} equal parts and ${n} are shaded. What fraction is shaded?`, `${n}/${d}`,
      [`${d}/${n}`, `${d - n}/${d}`, `${n}/${d - n}`, `${n}/${d + 1}`, `${n + 1}/${d}`, `${n - 1}/${d}`], `${n} of the ${d} equal parts are shaded.`];
  }],
  ['Equal fractions', 'Find a fraction equal to a given one', (k) => {
    const d = k + 3, n = d - 1, m = k % 3 + 2;
    return [`Which fraction is equal to ${n}/${d}?`, `${n * m}/${d * m}`,
      [`${n + m}/${d + m}`, `${n * m}/${d * m + 1}`, `${n * m + 1}/${d * m}`, `${n * m - 1}/${d * m}`, `${n * m}/${d}`], `Multiply the top and the bottom by ${m}.`];
  }],
  ['Simplest form', 'Write a fraction in simplest form', (k) => {
    const d = k + 3, n = d - 1, m = k % 4 + 2;
    return [`Write ${n * m}/${d * m} in simplest form.`, `${n}/${d}`,
      [`${n}/${d + 1}`, `${n + 1}/${d + 2}`, `${n}/${d + 3}`, `${n + 3}/${d + 4}`, `${n + 1}/${d + 5}`], `Divide the top and the bottom by ${m}.`];
  }],
  ['Comparing', 'Pick the greater of several fractions', (k) => {
    const n = k % 3 + 2, d = k + 5;
    return ['Which of these fractions is the greatest?', `${n}/${d}`, [1, 2, 3, 4].map(step => `${n}/${d + step}`),
      'When the tops match, fewer parts in the whole means larger parts.'];
  }],
  ['Adding like fractions', 'Add fractions with the same denominator', (k) => {
    const d = 2 * k + 7, a = k % 3 + 1, b = k % 2 + 2;
    return [`${a}/${d} + ${b}/${d} = ?`, simplest(a + b, d),
      [`${a + b}/${2 * d}`, `${a + b + 1}/${d}`, `${a * b}/${d}`, `${a + b}/${d + 1}`, `${a + b + 2}/${d}`, `${a + b}/${d + 2}`], `The parts are the same size, so add the tops: ${a} + ${b}.`];
  }],
  ['Subtracting like fractions', 'Subtract fractions with the same denominator', (k) => {
    const d = 2 * k + 9, b = k % 3 + 2, a = b + k % 2 + 3;
    return [`${a}/${d} - ${b}/${d} = ?`, simplest(a - b, d),
      [`${a + b}/${d}`, `${a - b + 1}/${d}`, `${a - b}/${2 * d}`, `${a - b + 2}/${d}`, `${a - b}/${d + 1}`, `${a - b}/${d + 2}`], `The parts are the same size, so subtract the tops: ${a} - ${b}.`];
  }],
  ['Adding unlike fractions', 'Rewrite with a common denominator, then add', (k) => {
    const p = k + 3, q = p + 1;
    return [`1/${p} + 1/${q} = ?`, simplest(p + q, p * q),
      [`2/${p + q}`, `1/${p * q}`, `2/${p * q}`, `${p + q}/${p + q + 1}`, `${p + q + 1}/${p * q}`], `Use ${p * q} as the common denominator: ${q}/${p * q} + ${p}/${p * q}.`];
  }],
  ['Times a whole number', 'Multiply a fraction by a whole number', (k) => {
    const d = 2 * k + 11, n = k % 2 + 2, m = k % 3 + 2;
    return [`${m} × ${n}/${d} = ?`, simplest(m * n, d),
      [`${m * n}/${m * d}`, `${m + n}/${d}`, `${n}/${m * d}`, `${m * n + 1}/${d}`, `${m * n}/${d + 1}`, `${m * n + 2}/${d}`], `Multiply the top by ${m}; the size of the parts stays the same.`];
  }],
  ['Fraction of an amount', 'Find a fraction of a whole number', (k) => {
    const d = k % 4 + 3, n = d - 1, m = k + 3;
    return [`What is ${n}/${d} of ${d * m}?`, String(n * m),
      [n * m + 2, n * m - 1, n * m + d, n * m + 1, n * m + 3].map(String), `One part is ${d * m} ÷ ${d} = ${m}, and ${n} parts make ${n * m}.`];
  }],
  ['Multiplying fractions', 'Multiply one fraction by another', (k) => {
    const a = k % 3 + 1, b = a + 1, c = k + 1, d = c + 2;
    return [`${a}/${b} × ${c}/${d} = ?`, simplest(a * c, b * d),
      [`${a + c}/${b + d}`, `${a * c}/${b + d}`, `${a * c + 1}/${b * d}`, `${a * c + 2}/${b * d}`, `${a * c}/${b * d + 1}`, `${a * c}/${b * d + 3}`], `Multiply the tops, ${a} × ${c}, and the bottoms, ${b} × ${d}, then simplify.`];
  }],
];

function fractionLessons() {
  const lessons = [];
  for (let round = 0; round < 3; round += 1) {
    FRACTION_KINDS.forEach(([title, objective, build]) => {
      const name = round === 0 ? title : `${title}, ${round === 1 ? 'more practice' : 'challenge'}`;
      const items = Array.from({ length: 5 }, (_, index) => {
        const [prompt, answer, choices, why] = build(round * 5 + index);
        return { prompt, answer, decoys: wrong(answer, choices), where: name, why };
      });
      lessons.push({ title: name, objective, items });
    });
  }
  return lessons;
}

const authored = lessons => lessons.map(([title, objective, block]) => ({ title, objective, items: authoredItems(block) }));

export const COURSES = [
  { id: 'fractions-step-by-step', subject: 'math', title: 'Fractions, Step by Step', color: '#2f6f8f', parts: ['First steps', 'More practice', 'Challenge'], lessons: fractionLessons() },
  { id: 'kitchen-garden-botany', subject: 'science', title: 'Kitchen Garden Botany', color: '#3f7a4a', parts: ['How a plant is built', 'Flowers, fruits and seeds'], lessons: authored(BOTANY) },
  // Filed under arts: School asks for the lesson and the daily reading together
  // when both sit under English.
  { id: 'scenes-from-shakespeare', subject: 'arts', title: 'Scenes from Shakespeare', color: '#7a3340', parts: ['Playhouse and comedies', 'Tragedies and late work'], lessons: authored(SHAKESPEARE) },
  { id: 'everyday-french-phrases', subject: 'language', title: 'Everyday French Phrases', color: '#4a4f8c', parts: ['At home', 'Out and about'],
    lessons: FRENCH.map(([title, phrases]) => ({ title, objective: `Recognize five French phrases: ${title.toLowerCase()}`, items: frenchItems(title, phrases) })) },
].map(course => ({
  ...course,
  lessons: course.lessons.map((lesson, index) => {
    const number = String(index + 1).padStart(2, '0');
    const file = `${number}-${slug(lesson.title)}`;
    return {
      ...lesson, file, part: partId(Math.floor(index * course.parts.length / course.lessons.length)), unitId: `${course.id}-${number}`, bankId: `${course.subject}/${course.id}/${file}/quiz`,
      items: lesson.items.map((item, at) => ({ id: `q${at + 1}`, ...item })),
    };
  }),
}));

export function courseIndexFile(course) {
  return {
    schema: 'school.course/v2', work: course.id, title: course.title, subject: course.subject,
    category: 'course', medium: 'paper', poster: 'poster.jpg',
    structure: { shape: 'modules', module: 'part', items: { from: 'units', order: 'sequence' } },
    modules: course.parts.map((title, index) => ({ module: partId(index), title })),
    progression: { mode: 'sequential', module_order: 'fixed', lesson_order: 'fixed' },
    grading: { gate: 'quiz', scope: 'item', pass_percent: PASS_PERCENT, exit: `Every lesson quiz passed at ${PASS_PERCENT} percent` },
    source: { title: WRITTEN },
  };
}

export function lessonFile(course, lesson, index) {
  return {
    schema: 'school.question-bank/v2', id: lesson.bankId, title: lesson.title,
    lesson: {
      schema: 'school.unit/v1', unitId: lesson.unitId, title: lesson.title, subject: course.subject,
      courseId: course.id, module: lesson.part, sequence: index + 1, grades: ['lower', 'upper'], objectives: [lesson.objective],
      bank: lesson.bankId, passing: { percent: PASS_PERCENT },
      provenance: { source: WRITTEN, reviewState: 'approved' },
    },
    items: lesson.items.map(item => ({
      id: item.id, type: 'multiple_choice', prompt: item.prompt, answer: item.answer, decoys: item.decoys,
      source: { page: item.where, zone: lesson.title }, feedback: { explanation: item.why },
    })),
  };
}

export { PASS_PERCENT };
