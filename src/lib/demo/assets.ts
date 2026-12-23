export type DemoPhotoAsset = {
  key: string;
  url: string;
  width: number;
  height: number;
  byteSize: number;
};

/**
 * Static placeholder evidence photos generated into beacon-demo/assets/photos/
 * and copied to /demo-assets/photos/ by beacon-demo/build.sh. Every asset is
 * purely synthetic vector-rendered art — zero real photos or EXIF data.
 */
export const DEMO_PHOTO_ASSETS: DemoPhotoAsset[] = [
  {
    key: "desk",
    url: "/demo-assets/photos/photo-01.jpg",
    width: 960,
    height: 720,
    byteSize: 48_200,
  },
  {
    key: "cafe",
    url: "/demo-assets/photos/photo-02.jpg",
    width: 960,
    height: 720,
    byteSize: 52_640,
  },
  {
    key: "transit",
    url: "/demo-assets/photos/photo-03.jpg",
    width: 960,
    height: 720,
    byteSize: 44_910,
  },
  {
    key: "park",
    url: "/demo-assets/photos/photo-04.jpg",
    width: 960,
    height: 720,
    byteSize: 56_380,
  },
];
