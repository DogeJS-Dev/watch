# shared (vendored copy)

This folder is a **vendored copy** of the source that Shop mode, Payment Links and Watch all build from
(DOM helpers, exchange-rate and server settings, the free public service budget, storage and the QR code).
It is not a package of its own and it is bundled into this repository's build.

- The canonical copy is in the **payment-links** repository: https://github.com/DogeJS-Dev/payment-links/tree/main/shared
- `shop-mode`, `payment-links` and `watch` each carry an identical copy, at the same path, so a change is made once and copied three times.
- Do not edit these files here. Change the canonical copy in **payment-links**, then copy the folder into the other two repositories:

```sh
# from a folder that holds checkouts of the three repositories next to each other
for r in shop-mode watch; do rm -rf $r/shared && cp -R payment-links/shared $r/shared; done
```

Then build and test each repository, and tag a new version in each.
