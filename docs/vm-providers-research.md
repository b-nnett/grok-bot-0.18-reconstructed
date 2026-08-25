# VM providers for the cloud box workload

Research checked 2026-08-25. Prices are the providers' advertised on-demand
monthly equivalents (normally excluding tax, snapshots, extra volumes and
overage) and should be re-read from the linked price calculators at
implementation time. “2 vCPU / 2 GB” means enough general-purpose capacity for
the current box workload; a plan with more memory is called out where the
provider does not sell that exact shape.

## Workload and integration boundary

The local implementation in `source/electron-main/box/local-docker-host-connector.ts`
starts:

* `public.ecr.aws/k0i0n2g5/cursorenvironments/universal:sand-box-latest`;
* with `--platform linux/amd64`, `--restart unless-stopped`, and Docker volumes
  for `/workspace` and `/home/box/sand-data`;
* with the gateway on container port 1340 and other internal services on
  1337, 1339, 6080, 6081 and 8790; and
* with a gateway token. Local mode binds all six published ports to loopback.

A cloud adapter should put the VM behind a provider firewall/security group,
publish only the authenticated gateway (one TCP port), and use an SSH/cloud-init
bootstrap or image to install Docker and run the same container. It should not
publish the browser CDP or unauthenticated VNC ports. The x86-64 image is a
selection constraint: an ARM instance can work only with deliberate emulation
testing and will generally be a poor default.

## Comparison

| Provider | API-key authentication | Cheapest viable VM shape and indicative price | Regions / public TCP / Docker | Assessment |
|---|---|---|---|---|
| **Hetzner Cloud** | Project-scoped API token, sent as `Authorization: Bearer <token>`. Tokens can be read-only or read/write. | **CX22**, 2 vCPU / 4 GB / 40 GB, roughly **€4–5/mo** depending on location and current price revision. It is more memory than requested but a very good fit. | European and North American cloud locations (plus newer locations as published); a public IPv4 is available and Cloud Firewalls allow an inbound TCP rule for one port. Ubuntu/Debian images are available; install Docker with cloud-init or use a Docker-capable image. | Lowest-cost conventional VM in the shortlist, clean REST API and simple networking. Region choice is narrower than global hyperscalers. |
| **DigitalOcean** | Personal access token (PAT), project/account scoped, sent as a Bearer token. | **Basic Premium AMD 2 vCPU / 2 GiB / 60 GiB**, **$18/mo** (price page also shows hourly billing). | Broad global footprint across North America, Europe, Asia and Australia; public IPv4 and Cloud Firewalls support one public TCP port. Ubuntu/Debian Droplets and Docker marketplace/tutorial paths are available. | Excellent first integration: predictable API, straightforward create/inspect/delete flow, robust docs and no unusual networking model. |
| **Scaleway** | Organization/project API token or secret key, sent as `X-Auth-Token`/Bearer depending on API client. | **DEV1-S**, 2 vCPU / 2 GB / 20 GB, about **€6.55/mo** in the Instance API's Paris listing (region and current tariff apply). | European regions (Paris, Amsterdam, Warsaw, Milan and others listed by product); public IPv4 and security groups/NAT rules support a public TCP port. x86 DEV1-S and Ubuntu/Debian images are available; Docker is installed by bootstrap. | Very attractive price and exact size, but a smaller geographic footprint and less familiar API/ecosystem than the top two. Worth a later adapter, especially for EU deployments. |
| **Vultr** | Account API key, sent as `Authorization: Bearer <key>`; key permissions and allowed IPs can be restricted in the control panel. | **Cloud Compute 2 vCPU / 2 GB**, approximately **$15/mo** (verify the selected generation/location; plans and names change). | Large global location list; every instance has public networking and the Vultr firewall can allow one TCP port. Ubuntu/Debian and a Docker application image/one-click deployment are available. | Good global alternative with a simple API. Pricing/plan generations are more variable, so the adapter must discover plans rather than hard-code a label. |
| **Linode / Akamai Cloud** | Personal access token (PAT), sent as a Bearer token; OAuth is also available for user-facing delegated access. | No exact 2 vCPU / 2 GB shared plan in the usual catalog: the nearest **2 vCPU / 4 GB** shared instance is about **$24/mo**. | Global regions across the Americas, Europe and Asia-Pacific; public IPv4 and Cloud Firewall rules support one TCP port. Ubuntu/Debian and Docker-related marketplace images are available. | Mature API and good docs, but poor price/capacity match for this small workload compared with Hetzner, Scaleway and DigitalOcean. |
| **AWS Lightsail** | Uses AWS IAM access key ID + secret access key and AWS Signature Version 4 (or an IAM role); it is not a single bearer API key. | Linux/Unix **2 vCPU / 2 GB / 60 GB**, **$12/mo** on the current Lightsail price table, with a public IPv4 bundle. | Many AWS regions, though Lightsail availability is not identical to EC2. Instance networking/firewall rules allow one public TCP port; Ubuntu/Amazon Linux blueprints are available and Docker is installed over SSH/cloud-init. | Viable and inexpensive on paper, but credential signing, account/IAM setup, region/blueprint discovery and Lightsail-specific APIs make it a less pleasant first adapter. |
| **OVHcloud** | Public Cloud uses OVH application key, application secret and consumer key (or a scoped token obtained through the API); this is a multi-step signed/scoped model, not a simple PAT. | VPS catalog commonly starts below this workload but exact shapes vary; a practical **2 vCPU / 4 GB VPS-2** is roughly **$10–12/mo** in many regions. Public Cloud flavor/prices vary more. | OVH VPS/Public Cloud locations in Europe, North America and Asia-Pacific; public IPv4 and network/firewall rules support one TCP port. Ubuntu/Debian images support Docker installation. | Attractive European price and network, but API authentication/product split and region-specific catalog make implementation and support more involved. |
| **Fly.io Machines** | Machines API uses an organization/user bearer token; `flyctl auth token` or scoped deploy tokens are the usual operational route. | `shared-cpu-2x` with 2 GB RAM, roughly **$10–15/mo** before persistent volume, dedicated IPv4 and bandwidth charges; billing is per-second and region dependent. | Broad Fly regions/PoPs. A `services`/`[[services]]` or `http_service` definition exposes a TCP port through Fly Proxy (shared IPv6; dedicated IPv4 costs extra). Docker/OCI images are first-class, so no Docker daemon is needed on the guest. | Excellent container API and global ingress, but it is a managed-Machines platform rather than a normal VM: volume/lifecycle semantics, proxy behavior and extra IP costs complicate running this Docker-in-Docker-style box. |
| **AWS EC2** (additional relevant option) | IAM access keys, role credentials and SigV4; not a single API key. | x86 **t3.small**, 2 vCPU / 2 GiB, commonly around **$15–18/mo** compute depending on region/OS, plus EBS and public IPv4. ARM `t4g.small` is cheaper but conflicts with the current amd64 image unless tested under emulation. | Largest region footprint; VPC security groups permit one TCP port; Ubuntu/Amazon Linux images and Docker installation are standard. | More flexible than Lightsail and the long-term enterprise choice, but materially more IAM/VPC/cleanup surface than needed for the first adapter. |

## Provider-specific notes

### Authentication and secrets

The desktop app should accept a provider token as a secret, never log it, and
use a least-privilege token where the provider supports it. Provisioning needs
create/read/delete server permissions, image/region/plan discovery and usually
firewall or security-group permissions. A separate short-lived bootstrap or
gateway credential should be generated for the box; the provider API key should
not be placed inside the VM or container.

Lightsail, EC2 and OVH deserve special handling in the UI and implementation:
they require credential pairs/signing or a token-exchange flow rather than the
single Bearer-token experience offered by most of the other candidates.

### Networking

All conventional VM providers above can attach a public address and permit one
inbound TCP port using a provider firewall, security group, or VPS firewall.
That does not make the port safe by itself: use TLS or a strong gateway token,
restrict egress as appropriate, and configure the guest firewall too. Fly.io's
public port is service/proxy configuration rather than a conventional address
on the VM, and a dedicated IPv4 has a separate charge.

### Docker and image compatibility

On a normal x86 Ubuntu 24.04 or Debian image, Docker Engine can be installed by
cloud-init and the existing public ECR image can be pulled directly. “Docker
available” in the table therefore means “supported by a normal base image,” not
that the provider guarantees the app image. Before provisioning, the adapter
should check `linux/amd64` manifest availability, disk space, Docker daemon
health and the gateway health endpoint. Provider marketplace Docker images are
convenient but should not be trusted blindly; pin a reviewed bootstrap/image in
production.

## Recommendation

Integrate **Hetzner Cloud first** and **DigitalOcean second**.

1. **Hetzner** gives the best cost/capacity ratio by a wide margin: CX22 has two
   vCPUs and 4 GB RAM for about the price of a small managed service, with a
   simple token-authenticated API, public IPv4, firewall rules and ordinary
   x86 Ubuntu images. It is a strong default for cost-sensitive deployments.
2. **DigitalOcean** is the best second provider for integration confidence and
   geographic breadth. Its API and Droplet lifecycle are exceptionally direct,
   its 2 vCPU/2 GB shape is exact and its $18 price is easy to explain. It gives
   users a credible alternative when Hetzner has no nearby location or capacity.

Scaleway should be the next candidate if EU price is the main objective: its
exact DEV1-S shape is substantially cheaper, but the smaller footprint merits
more deployment testing first. Vultr is the next global alternative. Lightsail
and EC2 become more compelling when an existing AWS account, IAM role and VPC
are already available; Fly.io is best treated as a separate managed-container
backend rather than the first VM adapter.

## Sources

Official documentation and pricing pages consulted:

* [DigitalOcean Droplet pricing](https://www.digitalocean.com/pricing/droplets),
  [API reference](https://docs.digitalocean.com/reference/api/api-reference/),
  and [Cloud Firewall rules](https://docs.digitalocean.com/products/networking/firewalls/how-to/configure-rules/).
* [Hetzner Cloud pricing](https://www.hetzner.com/cloud/),
  [Cloud API documentation](https://docs.hetzner.cloud/), and
  [server overview](https://docs.hetzner.com/cloud/servers/overview/).
* [Vultr pricing](https://www.vultr.com/pricing/) and
  [Vultr API documentation](https://docs.vultr.com/).
* [Akamai/Linode pricing](https://www.linode.com/pricing/) and
  [Akamai Cloud documentation](https://techdocs.akamai.com/cloud-computing/docs/welcome).
* [AWS Lightsail pricing](https://aws.amazon.com/lightsail/pricing/) and
  [Lightsail API reference](https://docs.aws.amazon.com/lightsail/2016-11-28/api-reference/Welcome.html).
* [Scaleway pricing](https://www.scaleway.com/en/pricing/),
  [developer/API portal](https://www.scaleway.com/en/developers/api/), and the
  public [Instance server catalog API](https://api.scaleway.com/instance/v1/zones/fr-par-1/products/servers).
* [OVHcloud VPS](https://www.ovhcloud.com/en/vps/) and
  [OVHcloud API documentation](https://help.ovhcloud.com/csm/en-public-cloud-compute-api-keys?id=kb_article_view&sysparm_article=KB0043283).
* [Fly Machines API](https://fly.io/docs/machines/api/) and
  [Fly pricing](https://fly.io/docs/about/pricing/).
* [EC2 instance types](https://aws.amazon.com/ec2/instance-types/) and
  [EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/).

Provider pricing, locations and quotas change frequently. The production
adapter should discover current plans and locations through each provider API,
validate the requested x86-64 minimums, and show the final estimate before
creating a resource.
