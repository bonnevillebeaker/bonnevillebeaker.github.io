"""Science feed sources.

Every source starts locked down: headline + link only. Anything more has to be
switched on explicitly, and only counts when checked=True (terms actually read).

summary    True only where the terms I read allow showing the feed's own summary.
thumbnail  "off", or "check" (show only after that individual image's credit/licence passes).
hold       Not loaded at all until the terms question is resolved.
checked    True = terms read on REVIEWED_ON. `terms` is the page that was read.
nc_images  True = images are non-commercial only, so never shown while
           SITE_IS_COMMERCIAL is True.
nc_text    Same, for summaries (e.g. CC BY-NC-ND text).
credit     The attribution the source asks for. Show it next to every item.

House rule for ALL sources: show feed text exactly as supplied. No trimming,
rewording, or stripped links (Phys.org, ScienceDaily, CDC and others treat
alteration or failing to display content as a breach of their terms).

Terms change. Re-read a row's terms page before relying on it after ~6 months.
Never use agency logos (NCI, CDC, FDA, NASA, NSF, WHO...), and keep any sponsor
credit visually separate from government content so nothing implies endorsement.

Run this file to audit what is allowed. Run with --feeds to look for each
site's advertised feed URL (needs network).
"""
import re
import sys
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen

SITE_IS_COMMERCIAL = False  # set True if the site carries ads, affiliate links, paid placement or sponsor credits
REVIEWED_ON = "2026-12-12"
USER_AGENT = "science-feed-finder/0.2 (+https://bonnevillebeaker.github.io)"
MAX_PAGE_BYTES = 500_000

SOURCES = {}


def add(name, url, group, summary=False, thumbnail="off", checked=False,
        hold=False, feed=None, note="", terms=None, credit=None,
        nc_images=False, nc_text=False):
    if thumbnail not in ("off", "check"):
        raise ValueError(f"{name}: thumbnail must be 'off' or 'check'")
    if (summary or thumbnail != "off") and not checked:
        raise ValueError(f"{name}: summary/thumbnail need checked=True")
    if hold and (summary or thumbnail != "off"):
        raise ValueError(f"{name}: a held source cannot enable summary/thumbnail")
    SOURCES[name] = dict(url=url, group=group, summary=summary,
                         thumbnail=thumbnail, checked=checked, hold=hold,
                         feed=feed, note=note, terms=terms, credit=credit,
                         nc_images=nc_images, nc_text=nc_text,
                         reviewed=REVIEWED_ON if checked else None)


# ---- Reviewed: feed text may be shown as supplied (summary=True) -----------
add("Phys.org", "https://phys.org", "news", True, checked=True,
    terms="https://phys.org/feeds", credit="Phys.org",
    note="Free incl. commercial, as-is. Do not alter text, headlines or links; credit must stay.")
add("Medical Xpress", "https://medicalxpress.com", "news", True, checked=True,
    terms="https://medicalxpress.com/feeds/", credit="Medical Xpress",
    note="Same Science X feed terms as Phys.org (commercial OK, no alteration, credit stays).")
add("ScienceDaily", "https://www.sciencedaily.com", "news", True, checked=True,
    feed="https://www.sciencedaily.com/rss/all.xml",
    terms="https://www.sciencedaily.com/terms.htm", credit="ScienceDaily",
    note="Headline+summary only, never full text. No edits; omitting supplied content is a breach. "
         "Name 'Science Daily' in text as source of each item. Commercial use OK.")
add("Futurity", "https://www.futurity.org", "news", True, checked=True,
    terms="https://www.futurity.org/about/", credit="Futurity.org",
    note="Creative Commons 4.0 with attribution. About page does not name the variant (BY vs ND/NC): "
         "confirm on an article footer. Showing text unmodified is safe either way.")
add("MIT News", "https://news.mit.edu", "university", True, "check", True,
    terms="https://news.mit.edu/terms-of-use", credit="MIT News",
    nc_images=True,
    note="Credit 'MIT News' linking to the original story. Images are CC BY-NC-ND for "
         "non-commercial entities only.")
add("NCI", "https://www.cancer.gov", "government", True, "check", True,
    terms="https://www.cancer.gov/policies/copyright-reuse",
    credit="National Cancer Institute",
    note="Text free of copyright; credit NCI. Images mixed: only those labelled public domain / credited NCI. "
         "No NCI logo or PDQ mark.")
add("NIAID", "https://www.niaid.nih.gov", "government", True, "check", True,
    terms="https://www.niaid.nih.gov/global/copyright-and-reuse",
    credit="Courtesy: National Institute of Allergy and Infectious Diseases",
    note="Text mostly public domain. Public-domain images (e.g. NIAID Flickr) use the credit line above; "
         "other images case by case; WHO images are copyrighted.")
add("CDC", "https://www.cdc.gov", "government", True, "check", True,
    terms="https://www.cdc.gov/other/agencymaterials.html",
    credit="Centers for Disease Control and Prevention (CDC)",
    note="No change to wording; keep links intact; attribute; no CDC logo; must not imply endorsement. "
         "Site mixes public-domain and copyrighted material; reuse of only some images is permitted.")
add("FDA", "https://www.fda.gov", "government", True, "check", True,
    terms="https://www.fda.gov/website-policies",
    credit="U.S. Food and Drug Administration",
    note="Text and graphics not copyrighted unless otherwise noted. No FDA name/logo use implying endorsement.")
add("NASA", "https://www.nasa.gov", "government", True, "check", True,
    terms="https://www.nasa.gov/nasa-brand-center/images-and-media/",
    credit="NASA", nc_images=True,
    note="Images generally uncopyrighted, but commercial use has extra rules (logos, identifiable people, "
         "no implied endorsement). Insignia not allowed on sites with open advertising.")
add("NIH", "https://www.nih.gov", "government", True, "check", True,
    terms="https://www.nih.gov/node/24846", credit="NIH",
    note="Text by federal employees is usable for any purpose. NIH itself says assume images are "
         "copyrighted unless marked public domain.")
add("NSF", "https://www.nsf.gov", "government", True, checked=True,
    terms="https://www.nsf.gov/policies/reuse.jsp",
    credit="Courtesy: U.S. National Science Foundation",
    note="Most text freely copyable (credit optional). Photos/graphics need permission: images stay off. No NSF logo.")
add("NOAA", "https://www.noaa.gov", "government", True, "check", True,
    terms="https://noaa.gov/digital-library", credit="NOAA",
    note="US-gov-created material is public domain; credit NOAA; do not imply endorsement; no seals/logos. "
         "Subsites differ (e.g. NOAA Fisheries graphics need permission), so check each image.")
add("USGS", "https://www.usgs.gov", "government", True, "check", True,
    terms="https://www.usgs.gov/information-policies-and-instructions/crediting-usgs",
    credit="U.S. Geological Survey",
    note="Public domain; credit requested. Some non-USGS photos are copyrighted. Logo restricted.")

# ---- Reviewed 2026-12-12 (second pass) -------------------------------------
# Rows here override the headline-only entries of the same name further down.
def _open(name, url, group, terms, credit, note, thumbnail="off", **kw):
    """A reviewed source whose terms allow showing the feed summary."""
    add(name, url, group, True, thumbnail, True, terms=terms, credit=credit,
        note=note, **kw)


# Open-access research
_open("eLife", "https://elifesciences.org", "journal",
      "https://elifesciences.org/terms-and-conditions-of-use", "eLife (CC BY)",
      "CC BY, commercial OK, unless an item says otherwise. No logos.", "check")
for _name, _url in (("PLOS", "https://plos.org"),
                    ("PLOS ONE", "https://journals.plos.org/plosone"),
                    ("PLOS Biology", "https://journals.plos.org/plosbiology")):
    _open(_name, _url, "journal", "https://journals.plos.org/plosone/s/content-license",
          f"{_name} (CC BY)",
          "CC BY, commercial OK; cite author and source. Check each figure's caption.", "check")
_open("arXiv", "https://arxiv.org", "journal", "https://info.arxiv.org/help/api/tou.html",
      "arXiv. Thank you to arXiv for use of its open access interoperability.",
      "Titles and abstracts are CC0. No images; no arXiv branding.")

# Creative Commons newsrooms
_open("Knowable Magazine", "https://knowablemagazine.org", "news",
      "https://knowablemagazine.org/republish", "Knowable Magazine (CC BY-ND 4.0)",
      "Excerpts must stay intact and link to the original. Photos and art not covered.")
_open("Mongabay", "https://news.mongabay.com", "news",
      "https://news.mongabay.com/copyright/", "Mongabay (CC BY-ND 4.0)",
      "Credit author and Mongabay, link the article. Images: only those credited to Mongabay "
      "or the author, unaltered; non-commercial treated as required. Full-story republishing "
      "has extra rules (rewritten headline).", "check", nc_images=True)
_open("SAPIENS", "https://www.sapiens.org", "news",
      "https://sapiens.org/biology/denisovan-skull-found", "SAPIENS (CC BY-ND 4.0)",
      "Licence read on article footers, not a site-wide terms page. Photos excluded.")
_open("The Journalist's Resource", "https://journalistsresource.org", "news",
      "https://journalistsresource.org/?p=60952", "The Journalist's Resource (CC BY-ND)",
      "CC licence excludes each story's main image, so images stay off.")
_open("Carbon Brief", "https://www.carbonbrief.org", "news",
      "https://www.carbonbrief.org/newsletter-thank-you", "Carbon Brief (CC BY-NC-ND 4.0)",
      "Unadapted, non-commercial, with link. Images not reviewed.", nc_text=True)
_open("KFF Health News", "https://kffhealthnews.org", "news",
      "https://kffhealthnews.org/syndication/", "KFF Health News (CC BY-NC-ND 4.0)",
      "Name the reporter, keep links. Photos have per-image limits: off.", nc_text=True)
_open("UQ News", "https://news.uq.edu.au", "university",
      "https://news.uq.edu.au/republishing-guidelines", "UQ News (CC BY-NC-ND 4.0)",
      "Excerpts allowed with a link back and a 'read the full article on the UQ News website' "
      "call to action. Images vary.", nc_text=True)

# Observatories and space telescopes
for _name, _url, _terms in (
        ("ESO", "https://www.eso.org/public/news", "https://www.eso.org/public/copyright/"),
        ("ALMA Observatory", "https://www.almaobservatory.org",
         "https://www.almaobservatory.org/en/copyright-notice/")):
    _open(_name, _url, "government", _terms, f"{_name} (CC BY 4.0)",
          "Text is CC BY ONLY for press releases, announcements, pictures of the week and "
          "captions: load only those feeds. Show each image's full credit. No logos.", "check")
for _name, _url in (("ESA/Hubble", "https://esahubble.org"),
                    ("ESA/Webb", "https://esawebb.org")):
    _open(_name, _url, "government", _url + "/copyright/", f"{_name} (CC BY 4.0)",
          "Web text and images CC BY 4.0; show each image's full credit. No logos.", "check")

# US government
_open("NIST", "https://www.nist.gov", "government", "https://www.nist.gov/disclaimer", "NIST",
      "Public information unless marked copyrighted. Credit photos as shown.", "check")
_open("NIDDK", "https://www.niddk.nih.gov", "government", "https://www.niddk.nih.gov/copyright",
      "National Institute of Diabetes and Digestive and Kidney Diseases",
      "Mostly copyright free; some graphics licensed from third parties. No logos.", "check")
_open("NIMH", "https://www.nimh.nih.gov", "government",
      "https://www.nimh.nih.gov/index.php/site-info/policies",
      "National Institute of Mental Health",
      "Text public domain unless marked. Website images may NOT be reused.")
_open("NHLBI", "https://www.nhlbi.nih.gov", "government",
      "https://www.nhlbi.nih.gov/about/contact/trademark-branding-and-logo",
      "National Heart, Lung, and Blood Institute",
      "Mostly public domain. Images off: some are licensed, and NHLBI asks for no changes.")

# ---- Reviewed, restricted: headline + link only ----------------------------
add("Tech Xplore", "https://techxplore.com", "news", True, checked=True,
    terms="https://techxplore.com/feeds/", credit="Tech Xplore",
    note="Same Science X feed terms as Phys.org (commercial OK, no alteration, credit stays). "
         "Feed images not granted explicitly: thumbnails off.")
add("Nature", "https://www.nature.com", "journal", checked=True,
    feed="https://www.nature.com/nature.rss", credit="Nature",
    note="Springer Nature terms bar syndicating feeds 'except as specifically permitted'; no grant found. "
         "Headline+link only; ask permissions@nature.com (the feed's rights agent) before showing more.")
add("ESA", "https://www.esa.int", "government", thumbnail="check", checked=True, nc_images=True,
    terms="https://www.esa.int/ESA_Multimedia/Copyright_Notice_Images", credit="ESA",
    note="Images/videos are copyrighted; educational/editorial/informational use is allowed with credit, "
         "commercial use needs written authorisation. Show an image only per-image, and no implied endorsement. "
         "No text-reuse grant found: headline+link only.")
add("CERN", "https://home.cern", "government", thumbnail="check", checked=True,
    terms="https://copyright.web.cern.ch/", credit="CERN",
    note="CERN keeps copyright; images free for educational/informational use. Show an image only if "
         "it is individually labelled CC BY 4.0. Logo needs written approval.")
add("Science News", "https://www.sciencenews.org", "news", checked=True,
    terms="https://sciencenews.org/terms-of-service", credit="Science News",
    note="Reuse by case-by-case permission (permissions@sciencenews.org). Headline+link only.")
add("Stanford News", "https://news.stanford.edu", "university", checked=True,
    terms="https://www.stanford.edu/terms", credit="Stanford News",
    note="Site terms: personal, non-commercial use only. Headline+link only.")
add("The Conversation", "https://theconversation.com", "news", checked=True,
    terms="https://theconversation.com/republishing-guidelines",
    credit="The Conversation",
    note="CC BY-ND: no edits, credit+link, and no systematic republishing of all articles. An automatic "
         "excerpt feed is both. Headline+link only unless they approve excerpts.")

# ---- Held: do not load -----------------------------------------------------
add("STAT", "https://www.statnews.com", "news", hold=True, checked=True,
    terms="https://www.statnews.com/terms-condition/",
    note="Terms name RSS explicitly: personal, non-commercial use; no repackaging.")
add("WHO", "https://www.who.int", "government", hold=True, checked=True,
    terms="https://www.who.int/copyright",
    note="Commercial use needs permission; CC BY-NC-SA only for non-commercial; "
         "no use on company-sponsored websites; no WHO name/logo.")
add("EurekAlert!", "https://www.eurekalert.org", "news", hold=True, checked=True,
    terms="https://www.eurekalert.org/help",
    note="FAQ asks users not to duplicate content on other sites in a 'content aggregation' fashion "
         "without express permission. Email webmaster@eurekalert.org first.")

# ---- Not reviewed: headline + link only ------------------------------------
UNREVIEWED = {
    "news": [
        ("Scientific American", "https://www.scientificamerican.com"),
        ("New Scientist", "https://www.newscientist.com"),
        ("Live Science", "https://www.livescience.com"),
        ("Quanta Magazine", "https://www.quantamagazine.org"),
        ("Knowable Magazine", "https://knowablemagazine.org"),
        ("Undark", "https://undark.org"),
        ("Ars Technica", "https://arstechnica.com"),
        ("MIT Technology Review", "https://www.technologyreview.com"),
        ("IEEE Spectrum", "https://spectrum.ieee.org"),
        ("KFF Health News", "https://kffhealthnews.org"),
        ("MedPage Today", "https://www.medpagetoday.com"),
        ("Space.com", "https://www.space.com"),
        ("SpaceNews", "https://spacenews.com"),
        ("Sky & Telescope", "https://skyandtelescope.org"),
        ("Carbon Brief", "https://www.carbonbrief.org"),
        ("Mongabay", "https://news.mongabay.com"),
        ("Inside Climate News", "https://insideclimatenews.org"),
        ("Eos", "https://eos.org"),
        ("Physics World", "https://physicsworld.com"),
        ("Chemistry World", "https://www.chemistryworld.com"),
        ("The Scientist", "https://www.the-scientist.com"),
        # added
        ("Popular Science", "https://www.popsci.com"),
        ("Smithsonian Magazine", "https://www.smithsonianmag.com"),
        ("Discover Magazine", "https://www.discovermagazine.com"),
        ("ScienceAlert", "https://www.sciencealert.com"),
        ("Universe Today", "https://www.universetoday.com"),
        ("The Planetary Society", "https://www.planetary.org"),
        ("Yale Environment 360", "https://e360.yale.edu"),
        ("Grist", "https://grist.org"),
        ("Nautilus", "https://nautil.us"),
        ("Hakai Magazine", "https://hakaimagazine.com"),
        ("Fierce Biotech", "https://www.fiercebiotech.com"),
        ("BioPharma Dive", "https://www.biopharmadive.com"),
        ("Chemical & Engineering News", "https://cen.acs.org"),
        ("Physics Today", "https://pubs.aip.org/physicstoday"),
    ],
    "journal": [
        ("Science", "https://www.science.org"),
        ("PNAS", "https://www.pnas.org"),
        ("Cell", "https://www.cell.com"),
        ("The Lancet", "https://www.thelancet.com"),
        ("NEJM", "https://www.nejm.org"),
        ("JAMA", "https://jamanetwork.com"),
        ("BMJ", "https://www.bmj.com"),
        ("PLOS", "https://plos.org"),
        ("eLife", "https://elifesciences.org"),
        ("arXiv", "https://arxiv.org"),
        ("bioRxiv", "https://www.biorxiv.org"),
        ("medRxiv", "https://www.medrxiv.org"),
        # added
        ("Science Advances", "https://www.science.org/journal/sciadv"),
        ("Nature Communications", "https://www.nature.com/ncomms"),
        ("Scientific Reports", "https://www.nature.com/srep"),
        ("Frontiers", "https://www.frontiersin.org"),
        ("ChemRxiv", "https://chemrxiv.org"),
    ],
    "university": [
        ("Harvard Gazette", "https://news.harvard.edu"),
        ("Berkeley News", "https://news.berkeley.edu"),
        ("Caltech News", "https://www.caltech.edu/about/news"),
        ("Cambridge Research", "https://www.cam.ac.uk/research"),
        ("Oxford News", "https://www.ox.ac.uk/news"),
        # added
        ("Johns Hopkins Hub", "https://hub.jhu.edu"),
        ("Duke Today", "https://today.duke.edu"),
        ("Princeton News", "https://www.princeton.edu/news"),
        ("Yale News", "https://news.yale.edu"),
        ("UCLA Newsroom", "https://newsroom.ucla.edu"),
        ("University of Michigan News", "https://news.umich.edu"),
        ("Cornell Chronicle", "https://news.cornell.edu"),
    ],
    "government": [
        ("NIST", "https://www.nist.gov"),
        ("Department of Energy", "https://www.energy.gov"),
        # added
        ("EPA", "https://www.epa.gov"),
        ("NHGRI", "https://www.genome.gov"),
        ("NASA JPL", "https://www.jpl.nasa.gov"),
        ("NREL", "https://www.nrel.gov"),
    ],
    # URLs below were written from memory: run with --feeds to confirm each one.
    "local": [
        ("University of Utah (@theU)", "https://attheu.utah.edu"),
        ("Utah State University Today", "https://www.usu.edu/today"),
        ("KUER Science & Environment", "https://www.kuer.org/science-environment"),
        ("KSL", "https://www.ksl.com"),
        ("High Country News", "https://www.hcn.org"),
        ("Boise State Public Radio Environment", "https://www.boisestatepublicradio.org/environment"),
        ("WyoFile", "https://wyofile.com"),
        ("Montana Free Press", "https://montanafreepress.org"),
        ("Boise State News", "https://www.boisestate.edu/news"),
        ("University of Wyoming News", "https://www.uwyo.edu/news"),
        ("Colorado State Engineering", "https://engr.source.colostate.edu"),
        ("Northern Arizona University News", "https://in.nau.edu/news"),
        ("BYU News", "https://news.byu.edu"),
        ("Utah Geological Survey", "https://geology.utah.gov"),
    ],
}
# ---- Bulk additions: headline + link only until reviewed -------------------
# URLs written from memory: run `python science_sources.py --feeds` to confirm
# each one and find its advertised feed. Societies and museums sit under "news".
UNREVIEWED_MORE = {
    "news": [
        # general science and big outlets
        ("NPR Science", "https://www.npr.org/sections/science"),
        ("The Guardian Science", "https://www.theguardian.com/science"),
        ("BBC Future", "https://www.bbc.com/future"),
        ("BBC Science Focus", "https://www.sciencefocus.com"),
        ("PBS NOVA", "https://www.pbs.org/wgbh/nova"),
        ("National Geographic Science", "https://www.nationalgeographic.com/science"),
        ("Science Friday", "https://www.sciencefriday.com"),
        ("WIRED Science", "https://www.wired.com/category/science"),
        ("The Verge Science", "https://www.theverge.com/science"),
        ("Gizmodo", "https://gizmodo.com"),
        ("Futurism", "https://futurism.com"),
        ("Inverse", "https://www.inverse.com"),
        ("New Atlas", "https://newatlas.com"),
        ("Interesting Engineering", "https://interestingengineering.com"),
        ("CNET Science", "https://www.cnet.com/science"),
        ("Big Think", "https://bigthink.com"),
        ("Aeon", "https://aeon.co"),
        ("American Scientist", "https://www.americanscientist.org"),
        ("Cosmos Magazine", "https://cosmosmagazine.com"),
        ("Science News Explores", "https://www.snexplores.org"),
        ("Massive Science", "https://massivesci.com"),
        ("Sci.News", "https://www.sci.news"),
        ("Retraction Watch", "https://retractionwatch.com"),
        ("Science-Based Medicine", "https://sciencebasedmedicine.org"),
        ("Skeptical Inquirer", "https://skepticalinquirer.org"),
        ("Bulletin of the Atomic Scientists", "https://thebulletin.org"),
        ("Science Media Centre", "https://www.sciencemediacentre.org"),
        ("Science Magazine News", "https://www.science.org/news"),
        ("Nature News", "https://www.nature.com/news"),
        ("Nature Index", "https://www.nature.com/nature-index"),
        # health and biomedicine
        ("Medical News Today", "https://www.medicalnewstoday.com"),
        ("Medscape", "https://www.medscape.com"),
        ("Healio", "https://www.healio.com"),
        ("Endpoints News", "https://endpts.com"),
        ("BioSpace", "https://www.biospace.com"),
        ("Genetic Engineering & Biotechnology News", "https://www.genengnews.com"),
        ("Drug Discovery News", "https://www.drugdiscoverynews.com"),
        ("Labiotech", "https://www.labiotech.eu"),
        ("Technology Networks", "https://www.technologynetworks.com"),
        ("Lab Manager", "https://www.labmanager.com"),
        ("Neuroscience News", "https://neurosciencenews.com"),
        ("The Transmitter", "https://www.thetransmitter.org"),
        ("BrainFacts", "https://www.brainfacts.org"),
        ("Harvard Health", "https://www.health.harvard.edu"),
        ("Mayo Clinic News Network", "https://newsnetwork.mayoclinic.org"),
        ("Cleveland Clinic Newsroom", "https://newsroom.clevelandclinic.org"),
        ("American Heart Association Newsroom", "https://newsroom.heart.org"),
        ("American Cancer Society", "https://www.cancer.org"),
        ("Alzheimer's Association", "https://www.alz.org"),
        # physics, chemistry, math, engineering
        ("APS Physics Magazine", "https://physics.aps.org"),
        ("Symmetry Magazine", "https://www.symmetrymagazine.org"),
        ("CERN Courier", "https://cerncourier.com"),
        ("Plus Magazine", "https://plus.maths.org"),
        # space and astronomy
        ("Astronomy Magazine", "https://www.astronomy.com"),
        ("NASASpaceflight", "https://www.nasaspaceflight.com"),
        ("Spaceflight Now", "https://spaceflightnow.com"),
        ("The Space Review", "https://www.thespacereview.com"),
        ("SpacePolicyOnline", "https://spacepolicyonline.com"),
        ("Payload", "https://payloadspace.com"),
        ("EarthSky", "https://earthsky.org"),
        # earth, climate, environment, energy
        ("Earth.com", "https://www.earth.com"),
        ("E&E News", "https://www.eenews.net"),
        ("Climate Central", "https://www.climatecentral.org"),
        ("Anthropocene Magazine", "https://www.anthropocenemagazine.org"),
        ("Dialogue Earth", "https://dialogue.earth"),
        ("Down To Earth", "https://www.downtoearth.org.in"),
        ("Environmental Health News", "https://www.ehn.org"),
        ("Ensia", "https://ensia.com"),
        ("Earth Island Journal", "https://www.earthisland.org/journal"),
        ("Civil Eats", "https://civileats.com"),
        ("Canary Media", "https://www.canarymedia.com"),
        ("Heatmap", "https://heatmap.news"),
        # international
        ("ABC Science (Australia)", "https://www.abc.net.au/news/science"),
        ("SciDev.Net", "https://www.scidev.net"),
        ("Asia Research News", "https://www.asiaresearchnews.com"),
        ("Horizon Magazine (EU)", "https://projects.research-and-innovation.ec.europa.eu/en/horizon-magazine"),
        # societies and museums
        ("AAAS", "https://www.aaas.org"),
        ("American Chemical Society", "https://www.acs.org"),
        ("American Physical Society", "https://www.aps.org"),
        ("American Geophysical Union", "https://www.agu.org"),
        ("American Astronomical Society", "https://aas.org"),
        ("American Meteorological Society", "https://www.ametsoc.org"),
        ("Geological Society of America", "https://www.geosociety.org"),
        ("Ecological Society of America", "https://www.esa.org"),
        ("Society for Neuroscience", "https://www.sfn.org"),
        ("Society for Science", "https://www.societyforscience.org"),
        ("Royal Society", "https://royalsociety.org"),
        ("Royal Society of Chemistry", "https://www.rsc.org"),
        ("Institute of Physics", "https://www.iop.org"),
        ("American Institute of Physics", "https://www.aip.org"),
        ("American Museum of Natural History", "https://www.amnh.org"),
        ("Natural History Museum (London)", "https://www.nhm.ac.uk"),
        ("Exploratorium", "https://www.exploratorium.edu"),
    ],
    "journal": [
        ("Science Translational Medicine", "https://www.science.org/journal/stm"),
        ("Nature Medicine", "https://www.nature.com/nm"),
        ("Nature Physics", "https://www.nature.com/nphys"),
        ("Nature Climate Change", "https://www.nature.com/nclimate"),
        ("Nature Astronomy", "https://www.nature.com/natastron"),
        ("Nature Genetics", "https://www.nature.com/ng"),
        ("Nature Neuroscience", "https://www.nature.com/neuro"),
        ("Nature Ecology & Evolution", "https://www.nature.com/natecolevol"),
        ("Current Biology", "https://www.cell.com/current-biology"),
        ("PLOS ONE", "https://journals.plos.org/plosone"),
        ("PLOS Biology", "https://journals.plos.org/plosbiology"),
        ("Annals of Internal Medicine", "https://www.acpjournals.org/journal/aim"),
        ("JAMA Network Open", "https://jamanetwork.com/journals/jamanetworkopen"),
        ("BMC", "https://www.biomedcentral.com"),
        ("Genome Biology", "https://genomebiology.biomedcentral.com"),
        ("MDPI", "https://www.mdpi.com"),
        ("Physical Review Letters", "https://journals.aps.org/prl"),
        ("ACS Publications", "https://pubs.acs.org"),
        ("RSC Publishing", "https://pubs.rsc.org"),
        ("Journal of Neuroscience", "https://www.jneurosci.org"),
        ("Annual Reviews", "https://www.annualreviews.org"),
        ("PubMed", "https://pubmed.ncbi.nlm.nih.gov"),
        ("PubMed Central", "https://pmc.ncbi.nlm.nih.gov"),
        ("Europe PMC", "https://europepmc.org"),
        ("OSF Preprints", "https://osf.io/preprints"),
        ("Research Square", "https://www.researchsquare.com"),
        ("Preprints.org", "https://www.preprints.org"),
        ("EarthArXiv", "https://eartharxiv.org"),
        ("PsyArXiv", "https://psyarxiv.com"),
    ],
    "university": [
        ("Columbia News", "https://news.columbia.edu"),
        ("Penn Today", "https://penntoday.upenn.edu"),
        ("UChicago News", "https://news.uchicago.edu"),
        ("Northwestern Now", "https://news.northwestern.edu"),
        ("UC San Diego Today", "https://today.ucsd.edu"),
        ("UC Davis News", "https://www.ucdavis.edu/news"),
        ("UCSF News", "https://www.ucsf.edu/news"),
        ("UC Santa Barbara News", "https://news.ucsb.edu"),
        ("University of Washington News", "https://www.washington.edu/news"),
        ("UT Austin News", "https://news.utexas.edu"),
        ("Georgia Tech News", "https://news.gatech.edu"),
        ("Carnegie Mellon News", "https://www.cmu.edu/news"),
        ("Rice News", "https://news.rice.edu"),
        ("WashU Source", "https://source.wustl.edu"),
        ("Vanderbilt News", "https://news.vanderbilt.edu"),
        ("Emory News", "https://news.emory.edu"),
        ("BU The Brink", "https://www.bu.edu/articles"),
        ("Brown News", "https://www.brown.edu/news"),
        ("Dartmouth News", "https://home.dartmouth.edu/news"),
        ("MSU Today", "https://msutoday.msu.edu"),
        ("Penn State News", "https://www.psu.edu/news"),
        ("Ohio State News", "https://news.osu.edu"),
        ("Purdue Newsroom", "https://www.purdue.edu/newsroom"),
        ("UW-Madison News", "https://news.wisc.edu"),
        ("CU Boulder Today", "https://www.colorado.edu/today"),
        ("ASU News", "https://news.asu.edu"),
        ("Scripps Research", "https://www.scripps.edu/news-and-events"),
        ("Salk Institute", "https://www.salk.edu/news-release"),
        ("Broad Institute", "https://www.broadinstitute.org/news"),
        ("Cold Spring Harbor Laboratory", "https://www.cshl.edu/news-and-features"),
        ("Rockefeller University News", "https://www.rockefeller.edu/news"),
        ("HHMI News", "https://www.hhmi.org/news"),
        ("Allen Institute", "https://alleninstitute.org/news"),
        ("Max Planck Society", "https://www.mpg.de/press"),
        ("ETH Zurich News", "https://ethz.ch/en/news-and-events"),
        ("EPFL News", "https://actu.epfl.ch"),
        ("Imperial College News", "https://www.imperial.ac.uk/news"),
        ("UCL News", "https://www.ucl.ac.uk/news"),
        ("University of Edinburgh News", "https://www.ed.ac.uk/news"),
        ("Karolinska Institutet News", "https://news.ki.se"),
        ("University of Toronto News", "https://www.utoronto.ca/news"),
        ("University of Melbourne Pursuit", "https://pursuit.unimelb.edu.au"),
        ("University of Sydney News", "https://www.sydney.edu.au/news-opinion"),
        ("NUS News", "https://news.nus.edu.sg"),
    ],
    "government": [
        ("NIDDK", "https://www.niddk.nih.gov"),
        ("NIMH", "https://www.nimh.nih.gov"),
        ("NHLBI", "https://www.nhlbi.nih.gov"),
        ("NINDS", "https://www.ninds.nih.gov"),
        ("NIA", "https://www.nia.nih.gov"),
        ("NEI", "https://www.nei.nih.gov"),
        ("NIEHS", "https://www.niehs.nih.gov"),
        ("NIGMS", "https://www.nigms.nih.gov"),
        ("NIBIB", "https://www.nibib.nih.gov"),
        ("NIDA", "https://nida.nih.gov"),
        ("NIAMS", "https://www.niams.nih.gov"),
        ("NICHD", "https://www.nichd.nih.gov"),
        ("NLM", "https://www.nlm.nih.gov"),
        ("NCBI", "https://www.ncbi.nlm.nih.gov"),
        ("HHS", "https://www.hhs.gov"),
        ("DOE Office of Science", "https://www.energy.gov/science"),
        ("ARPA-E", "https://arpa-e.energy.gov"),
        ("Argonne National Laboratory", "https://www.anl.gov"),
        ("Oak Ridge National Laboratory", "https://www.ornl.gov"),
        ("Los Alamos National Laboratory", "https://www.lanl.gov"),
        ("Lawrence Berkeley National Laboratory", "https://newscenter.lbl.gov"),
        ("Lawrence Livermore National Laboratory", "https://www.llnl.gov"),
        ("Sandia National Laboratories", "https://www.sandia.gov"),
        ("Fermilab", "https://news.fnal.gov"),
        ("SLAC", "https://www.slac.stanford.edu"),
        ("Brookhaven National Laboratory", "https://www.bnl.gov"),
        ("Pacific Northwest National Laboratory", "https://www.pnnl.gov"),
        ("Idaho National Laboratory", "https://inl.gov"),
        ("NOAA Climate.gov", "https://www.climate.gov"),
        ("National Weather Service", "https://www.weather.gov"),
        ("National Hurricane Center", "https://www.nhc.noaa.gov"),
        ("National Park Service", "https://www.nps.gov"),
        ("USDA ARS", "https://www.ars.usda.gov"),
        ("US Fish & Wildlife Service", "https://www.fws.gov"),
        ("Smithsonian Institution", "https://www.si.edu"),
        ("NSIDC", "https://nsidc.org"),
        ("NCAR/UCAR", "https://news.ucar.edu"),
        ("NEON", "https://www.neonscience.org"),
        ("JAXA", "https://global.jaxa.jp"),
        ("CSIRO", "https://www.csiro.au"),
        ("Canadian Space Agency", "https://www.asc-csa.gc.ca"),
        ("ECDC", "https://www.ecdc.europa.eu"),
        ("EMBL", "https://www.embl.org/news"),
        ("ESO", "https://www.eso.org/public/news"),
        ("CNRS", "https://www.cnrs.fr/en"),
        ("DLR", "https://www.dlr.de/en"),
        ("UK Met Office", "https://www.metoffice.gov.uk"),
        ("UKRI", "https://www.ukri.org/news"),
        ("Wellcome", "https://wellcome.org"),
        ("Africa CDC", "https://africacdc.org"),
        ("IPCC", "https://www.ipcc.ch"),
        ("UNEP", "https://www.unep.org"),
        ("World Meteorological Organization", "https://wmo.int"),
        ("IAEA", "https://www.iaea.org"),
        ("ITER", "https://www.iter.org"),
        ("SETI Institute", "https://www.seti.org"),
        ("Planetary Science Institute", "https://www.psi.edu"),
        ("Webb Telescope (STScI)", "https://webbtelescope.org"),
        ("NOIRLab", "https://noirlab.edu"),
        ("ALMA Observatory", "https://www.almaobservatory.org"),
    ],
}

# ---- More additions: headline + link only ----------------------------------
# Also written from memory: confirm with --feeds.
UNREVIEWED_NEW = {
    "news": [
        ("SciTechDaily", "https://scitechdaily.com"),
        ("News-Medical", "https://www.news-medical.net"),
        ("SingularityHub", "https://singularityhub.com"),
        ("360info", "https://360info.org"),
        ("The Debrief", "https://thedebrief.org"),
        ("Sciworthy", "https://sciworthy.com"),
        ("Scienceline", "https://scienceline.org"),
        ("Noema", "https://www.noemamag.com"),
        ("Psyche", "https://psyche.co"),
        ("bioGraphic", "https://www.biographic.com"),
        ("The Revelator", "https://therevelator.org"),
        ("Yale Climate Connections", "https://yaleclimateconnections.org"),
        ("Circle of Blue", "https://www.circleofblue.org"),
        ("CIDRAP", "https://www.cidrap.umn.edu"),
        ("Healthbeat", "https://www.healthbeat.org"),
        ("Atlas Obscura", "https://www.atlasobscura.com"),
        ("Astrobiology", "https://astrobiology.com"),
        ("Sky at Night Magazine", "https://www.skyatnightmagazine.com"),
    ],
}

for _table in (UNREVIEWED, UNREVIEWED_MORE, UNREVIEWED_NEW):
    for group, sites in _table.items():
        for name, url in sites:
            if name not in SOURCES:  # never overwrite a reviewed row
                add(name, url, group)


# Outlets in the Intermountain West: their stories count as local even without a local author on a paper
LOCAL_SOURCES = {
    "University of Utah (@theU)", "Utah State University Today", "BYU News", "Utah Geological Survey",
    "KUER Science & Environment", "KSL", "High Country News", "Boise State Public Radio Environment",
    "WyoFile", "Montana Free Press", "Boise State News", "University of Wyoming News",
    "Colorado State Engineering", "Northern Arizona University News", "CU Boulder Today", "ASU News",
    "Los Alamos National Laboratory", "Sandia National Laboratories", "Idaho National Laboratory",
    "Pacific Northwest National Laboratory", "NREL", "NCAR/UCAR"}
# ---- Keeping non-science out ------------------------------------------------
# Some outlets have no science-only feed, so their whole feed arrives here. off_topic() applies the
# rules below to new stories and, on every run, to stories already saved.

# Only links whose path starts with one of these are kept
ONLY_PATHS = {
    "CNET Science": ("/science/",),
    "The Verge Science": ("/science/", "/space/"),
    "Atlas Obscura": ("/articles/",),     # leaves out the travel listings under /places/
}
# Links under these are dropped, for every outlet
SKIP_PATHS = ("/deals/", "/paid-content/", "/sponsored/", "/coupons/", "/outdoor-gear/", "/motorcycles/")
# Shopping and puzzle headlines, for every outlet
SKIP_TITLES = re.compile(
    r"\bcoupons?\b|\b(?:promo|discount) codes?\b|\bgift (?:guide|ideas for)\b|\b\d+% off\b|\bon sale\b"
    r"|\blowest price\b|\bbest\b.{0,60}(?<!trade )(?<!climate )\bdeals\b|\b(?:amazon|walmart|holiday|black friday|cyber monday)\b.{0,40}\bdeals\b"
    r"|\bNYT (?:strands|connections|mini|crossword)\b|\bwordle\b", re.I)
# Fields that are mostly not science at these outlets (as sorted by the model)
_NEWSROOM = {"Other", "Social Sciences"}
_GADGETS = {"Other", "Social Sciences", "Technology & Engineering"}
DROP_FIELDS = {
    "KSL": _NEWSROOM, "WyoFile": _NEWSROOM, "Montana Free Press": _NEWSROOM, "NPR Science": _NEWSROOM,
    "Heatmap": _NEWSROOM,
    "WIRED Science": _GADGETS, "Gizmodo": _GADGETS, "Futurism": _GADGETS, "Inverse": _GADGETS,
    "Atlas Obscura": _GADGETS,
    "Popular Science": {"Other"}, "New Atlas": {"Other"},
}


def off_topic(source, title, link, field=None):
    """True if a story should be left out. `field` is only given once the model has sorted it."""
    path = urlparse(link).path.lower()
    only = ONLY_PATHS.get(source)
    return bool((only and not path.startswith(only))
                or any(p in path for p in SKIP_PATHS)
                or SKIP_TITLES.search(title)
                or (field and field in DROP_FIELDS.get(source, ())))


# ---- How each source must be credited next to its summary (checked 2026-12-22) ----------------
# Only used where a summary is shown; headline-only items just name the outlet.
#   credit   the text shown as the source.      prefix   text placed before it ("Source: ").
#   license  (name, link to the licence deed).  byline   "required", "if_supplied" or None.
#   by_fmt   how a byline is written.           links    keep hyperlinks found inside the summary.
#   origin   a line linking to the original ("Originally published on ...").
#   cta      a call to action linking to the original.
#   gate     True: a summary saved before bylines/links were recorded is hidden, because its credit
#            can no longer be checked. Sources whose feeds carry neither (checked) are not gated.
_BY4 = ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/")
_BYND4 = ("CC BY-ND 4.0", "https://creativecommons.org/licenses/by-nd/4.0/")
_BYNCND4 = ("CC BY-NC-ND 4.0", "https://creativecommons.org/licenses/by-nc-nd/4.0/")
_CC0 = ("CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/")
ATTRIB = {
    # Science X: "do not alter text, headlines or links; credit must stay". Their feed summaries carry
    # no links or bylines (Phys.org feed checked 2026-12-22), so older summaries are unaffected.
    "Phys.org": dict(credit="Phys.org", links=True),
    "Medical Xpress": dict(credit="Medical Xpress", links=True),
    "Tech Xplore": dict(credit="Tech Xplore", links=True),
    # RSS terms: credit must list "Science Daily" in text as the source of each article; no edited links.
    "ScienceDaily": dict(credit="Science Daily", prefix="Source: ", links=True),
    "NASA": dict(credit="NASA"),
    # Creative Commons 4.0: keep the creator's name when supplied, name the licence and link to it.
    "Futurity": dict(credit="Futurity.org", license=_BY4, byline="if_supplied", links=True, gate=True),
    "eLife": dict(credit="eLife", license=_BY4, byline="if_supplied", links=True, gate=True),
    "ESO": dict(credit="ESO", license=_BY4, byline="if_supplied", links=True, gate=True),
    "ALMA Observatory": dict(credit="ALMA Observatory", license=_BY4, byline="if_supplied", links=True, gate=True),
    "ESA/Hubble": dict(credit="ESA/Hubble", license=_BY4, byline="if_supplied", links=True, gate=True),
    "ESA/Webb": dict(credit="ESA/Webb", license=_BY4, byline="if_supplied", links=True, gate=True),
    "PLOS": dict(credit="PLOS", license=_BY4, byline="required", links=True, gate=True),
    "PLOS ONE": dict(credit="PLOS ONE", license=_BY4, byline="required", links=True, gate=True),
    "PLOS Biology": dict(credit="PLOS Biology", license=_BY4, byline="required", links=True, gate=True),
    # Republishing page: byline "By Name, The Journalist's Resource", a prominent line saying it was
    # originally published there, linked to the original, and all hyperlinks kept.
    "The Journalist's Resource": dict(credit="The Journalist's Resource", license=_BYND4, byline="required",
                                      by_fmt="By {by}, The Journalist's Resource", links=True, gate=True,
                                      origin="Originally published on The Journalist's Resource"),
    # Syndication page: byline with the reporter's name and KFF Health News; keep all story hyperlinks;
    # partial use must be attributed to KFF Health News and link to the original.
    "KFF Health News": dict(credit="KFF Health News", license=_BYNCND4, byline="required",
                            by_fmt="By {by}, KFF Health News", links=True, gate=True),
    "Mongabay": dict(credit="Mongabay", license=_BYND4, byline="required", by_fmt="By {by}, Mongabay",
                     links=True, gate=True),
    "Knowable Magazine": dict(credit="Knowable Magazine", license=_BYND4, byline="if_supplied", links=True, gate=True),
    "SAPIENS": dict(credit="SAPIENS", license=_BYND4, byline="if_supplied", links=True, gate=True),
    "Carbon Brief": dict(credit="Carbon Brief", license=_BYNCND4, byline="if_supplied", links=True, gate=True),
    "UQ News": dict(credit="UQ News", license=_BYNCND4, byline="if_supplied", links=True, gate=True,
                    cta="Read the full article on the UQ News website"),
    "MIT News": dict(credit="MIT News", credit_links=True),          # credit links to the original story
    "CDC": dict(credit="Centers for Disease Control and Prevention (CDC)", links=True, gate=True),
    "arXiv": dict(credit="arXiv. Thank you to arXiv for use of its open access interoperability.", license=_CC0),
}


# ---- How many of a source's stories may be kept at all (checked 2026-12-23) -------------------------
# ScienceDaily RSS terms: no storing data "retrieved from or derived from" the feed "beyond the normal amount
# provided by Science Daily (approximately 40 headlines and summaries)", and no entering it into a database
# without written consent. "Failure to display content" is also a violation, so older stories are removed
# entirely (headline, summary, and the topic tracker's vectors), never shown cut down.
STORE_MAX = {"ScienceDaily": 40}


def attribution(name):
    """The credit rules for a source, filled in with safe defaults."""
    a = dict(ATTRIB.get(name) or {})
    a.setdefault("credit", (SOURCES.get(name) or {}).get("credit") or name)
    for k, v in (("prefix", ""), ("license", None), ("byline", None), ("by_fmt", "By {by}"),
                 ("links", False), ("origin", None), ("cta", None), ("gate", False), ("credit_links", False)):
        a.setdefault(k, v)
    return a


def allowed(name):
    """The ONLY function the loader should use to decide what may be shown.

    Returns None for unknown or held sources.
    """
    s = SOURCES.get(name)
    if s is None or s["hold"]:
        return None
    return {
        "headline": True,
        "link": True,
        "summary": bool(
            s["summary"] and s["checked"]
            and not (SITE_IS_COMMERCIAL and s["nc_text"])),
        "thumbnail_check": bool(
            s["thumbnail"] == "check" and s["checked"]
            and not (SITE_IS_COMMERCIAL and s["nc_images"])),
        "credit": s["credit"] or name,
        "attrib": attribution(name),
        "keep_max": STORE_MAX.get(name),
    }


def active_sources():
    """Sources that are safe to load under the current settings."""
    return {n: s for n, s in SOURCES.items() if allowed(n) is not None}


def thumbnails_possible(name):
    """True if this source's images are worth checking one by one."""
    a = allowed(name)
    return bool(a and a["thumbnail_check"])


def audit():
    print(f"SITE_IS_COMMERCIAL = {SITE_IS_COMMERCIAL}")
    for name, s in SOURCES.items():
        a = allowed(name)
        if a is None:
            state = "HOLD"
        else:
            state = "headline+link"
            if a["summary"]:
                state = "summary"
            if a["thumbnail_check"]:
                state += " + thumbnails (check each)"
        flag = "" if s["checked"] else "  [not reviewed]"
        print(f"{name:32} {state}{flag}")


class _FeedFinder(HTMLParser):
    def __init__(self):
        super().__init__()
        self.feeds = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        kind = (a.get("type") or "").lower()
        if tag == "link" and kind in ("application/rss+xml", "application/atom+xml") and a.get("href"):
            self.feeds.append(a["href"])


def discover(url):
    if urlparse(url).scheme not in ("http", "https"):
        raise ValueError(f"not an http(s) url: {url}")
    req = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(req, timeout=15) as resp:
        html = resp.read(MAX_PAGE_BYTES).decode("utf-8", errors="replace")
    finder = _FeedFinder()
    finder.feed(html)
    return [urljoin(url, f) for f in finder.feeds]


if __name__ == "__main__":
    if "--feeds" in sys.argv:
        for name, src in active_sources().items():
            try:
                found = src["feed"] or ", ".join(discover(src["url"])) or "none advertised"
            except Exception as err:  # keep going if one site fails
                found = f"failed: {err}"
            print(f"{name}: {found}")
    else:
        audit()
