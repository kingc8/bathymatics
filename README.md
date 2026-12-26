# Exploring NASA's bathymetry dataset visually.

https://kingc8.github.io/bathymatics/

Contains real NASA elevation maps that can be scaled in real-time.

## Explore approximately 15,000 years ago

The −105 m preset is a representative value within the range of roughly −100 to −110 m estimated for that interval. See Lambeck et al. (2014), *Sea level and global ice volumes from the Last Glacial Maximum to the Holocene*, PNAS 111(43), 15296–15303.
https://doi.org/10.1073/pnas.1411762111

Interesting regions to rotate toward include Beringia (the shelf joining Siberia and Alaska), Doggerland (North Sea), Sundaland (the exposed shallow shelf around Southeast Asia), and Sahul (Australia and New Guinea). Lower sea levels exposed continental shelves and land bridges, but the actual ice-age coastlines depended on regional land uplift/subsidence, ice-sheet extent, changing ocean circulation, sedimentation, erosion, and gravitational adjustments to redistributing ice and water. This demo simply thresholds modern elevations globally: it does not reconstruct ice sheets, paleoclimate, regional ancient sea level, past terrain, or archaeological sites. In particular, any colored patch above the selected sea level is not a guarantee of dry, habitable land in the past. Inland basins below the chosen waterline also receive water shading even if disconnected from the actual ocean.

Background reading:
- USGS, Geology of Bering Land Bridge National Preserve: https://www.usgs.gov/geology-and-ecology-of-national-parks/geology-bering-land-bridge-national-preserve
- University of Birmingham, Mapping Doggerland: https://archaeologydataservice.ac.uk/researchframeworks/mesolithic/wiki/Doggerland
- Voris (2000), Maps of Pleistocene sea levels in Southeast Asia: shorelines, river systems and time durations: https://doi.org/10.1046/j.1365-2699.2000.00489.x

## Controls

- **Sea level (metres):** −200 to +100 m, relative to current mean sea level. Each change moves the ocean sphere and shifts the land/water boundary of the terrain fragment shader. The slider uses increments of 1 m for convenient interaction, not to imply 1 m spatial or elevation accuracy.
- **Today / ~15,000 years ago:** one-click presets for 0 m and −105 m, respectively. The latter is an illustrative global mean estimate rather than an exact date-specific reconstruction. These buttons change only the sea level, not the camera orientation or other settings.
- Scale: 0.4×–1.6× (physical globe size in scene units).
- Camera altitude: logarithmic zoom from a wide orbital view to roughly 10 km above the local visible surface at 1× scale and a landscape viewport. The altitude readout is approximate.
- Scroll the mouse wheel or use a trackpad/pinch gesture over the viewport to zoom. The altitude slider is synchronized. With the globe keyboard-focused, + and - zoom.
- Vertical exaggeration: 0× (flat sphere)–60×; 1× uses approximate actual elevation scale.
- Atmosphere: 0–200%.
- Ocean opacity: 0% (hidden, showing the seabed) to 100% (opaque), default 60%. With water visible the camera stays above the sea-level sphere; hide it to zoom directly toward the seafloor. Opacity and sea level are independent.
- Drag anywhere in the viewport to orbit using a quaternion trackball. Circular drags near the edges can roll the camera. Arrow keys orbit; Q/E rolls left/right. There are no poles or clamped Euler angles. Rotation sensitivity decreases closer to the surface so small areas are easy to explore.
- Reset restores the initial camera orientation, zoom, scale, relief, sea level, ocean opacity and atmosphere. Desktop uses a left-hand control panel; narrow screens stack the controls above the canvas.

## Visual notes

This is a visualization, not a precise terrain model. NASA's imagery is scaled and clipped to the ranges above, so higher mountains and deeper trenches are not represented at their full elevations. The atmosphere is an artistic view-angle/exponential rim, not a physically based Rayleigh/Mie model. At extreme exaggeration, raised terrain and the analytic glow can visibly deviate from a real atmosphere. The stars are real catalog-derived imagery in a decorative world orientation, not aligned to a particular observation date. The sky rotates with the orbital camera but never translates, approximating an infinite-distance skybox. At the closest zoom the global NASA elevation raster has limited spatial detail (about 10 km/texel at the equator), so smooth or pixel-scale surface patches are expected; higher-resolution tiled terrain is the next step for detailed regional exploration. The sea-level sphere is an illustrative water overlay; opacity does not change sea level or measure ocean transparency.

## Texture assets and credits

| Asset | Size | Source |
| --- | --- | --- |
| assets/atlantis-sidebar.webp | Decorative sidebar background | Original AI-generated concept illustration of mythological Atlantis |
| assets/topography.png | 4096 × 2048, 8-bit grayscale | NASA Earth Observatory / GEBCO, original 5400 × 2700 GeoTIFF, resampled to a lossless PNG |
| assets/bathymetry.png | 4096 × 2048, 8-bit grayscale | NASA Earth Observatory / GEBCO, original 5400 × 2700 GeoTIFF, resampled to a lossless PNG |
| assets/stars/{px,nx,py,ny,pz,nz}.jpg | Six 1024 × 1024 RGB faces | NASA Scientific Visualization Studio, Deep Star Maps 2020; 4K linear OpenEXR source converted to display RGB and projected into WebGL-oriented cubemap faces |

**Topography/bathymetry:** imagery by Jesse Allen, NASA Earth Observatory, using data from the General Bathymetric Chart of the Oceans (GEBCO), produced by the British Oceanographic Data Centre.

Source page:
https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/

Original GeoTIFFs:
https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/topography/gebco_08_rev_elev_5400x2700.tif
https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bathymetry/gebco_08_rev_bath_5400x2700.tif

**Deep Star Maps 2020** — NASA Scientific Visualization Studio; Ernie Wright (USRA); with star-catalog data from Hipparcos, Tycho, Gaia and other catalogs credited on the source page. The original 4096 × 2048 EXR was converted to display RGB and reprojected to six 1024 × 1024 cube faces.
https://science.nasa.gov/svs/deep-star-maps-2020/
https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004800/a004851/starmap_2020_4k.exr

This is an independent demo; no NASA affiliation or endorsement is implied.
