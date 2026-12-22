// Marks for AI providers and for the makers of the models they serve.
import { Server, Waypoints } from 'lucide-react';
import { BRAND_ICONS, type BrandIcon } from '../../lib/brandIcons';
import { modelBrand, providerPreset } from '../../lib/aiProviders';

function Brand({ name }: { name: BrandIcon }) {
  return (
    <svg className="ai-brand" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true">
      <path d={BRAND_ICONS[name]} />
    </svg>
  );
}

export function ProviderIcon({ id }: { id: string }) {
  const icon = providerPreset(id)?.icon;
  if (icon) return <Brand name={icon} />;
  return id === 'aiproxy' ? <Waypoints className="ai-brand" aria-hidden="true" /> : <Server className="ai-brand" aria-hidden="true" />;
}

/** The maker's mark where one provider serves many makers' models, or the provider's. */
export function ModelIcon({ provider, model }: { provider: string; model: string }) {
  const brand = modelBrand(provider, model);
  return brand ? <Brand name={brand} /> : <ProviderIcon id={provider} />;
}
