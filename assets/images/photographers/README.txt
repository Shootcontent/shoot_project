Photographer portraits for the website.

Drop three files in here, named exactly:

    jordan-lee.jpg
    divine.jpg
    wilsy.jpg

Portrait crop, roughly 4:5 (e.g. 1000 x 1250). At least 800 x 1000 —
they render large on desktop. JPEG, under ~400KB each so the page stays
quick; these load lazily but they are still the heaviest thing on it.

Shoot or crop with the face in the UPPER half of the frame. The site
crops to 50% 25% so heads survive narrow screens, and a face centred in
the frame will sit too low.

The name sits large across the MIDDLE of the card, so leave the middle
band of the frame reasonably plain — a busy or very bright patch right
behind the type is the one thing that makes the name hard to read. A
scrim darkens the centre automatically, but it can only do so much.

They are displayed in black and white and come up in colour on hover,
so pick images that read well without colour.

Once a photo is in, delete that card's <div class="shooter-placeholder">
in index.html. When all three are in, the .shooter-placeholder CSS rule
can go too.
