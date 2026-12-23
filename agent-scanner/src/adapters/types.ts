export interface PlatformVariant {
  id: string; sku?: string; price?: string; available?: boolean;
  /** Dimension or attribute name → value. */
  options: Record<string, string>;
  selector: Record<string, string>;
}
export interface PlatformProduct {
  platform: 'shopify' | 'woocommerce';
  source: string;
  parentId?: string; sku?: string;
  variants: PlatformVariant[];
  /** True when `variants` is the full public list for this product. */
  complete: boolean;
  variable: boolean;
  optionNames: string[];
  defaultId?: string;
}
export interface PlatformSignals { asset: boolean; form: boolean }

const DIMENSIONS: Record<'size' | 'color' | 'material', RegExp> = {
  size: /^(size|sizes|größe|grösse|groesse|taille|talla|tamaño|taglia|maat|tamanho|storrelse|storlek|מידה|גודל)$/i,
  color: /^(colou?r|colou?rs|farbe|couleur|colore?|kleur|cor|farve|färg|צבע)$/i,
  material: /^(materials?|matériau|matière|materiale|materiaal|חומר)$/i,
};
export type Dimension = keyof typeof DIMENSIONS;
export const DIMENSION_NAMES = Object.keys(DIMENSIONS) as Dimension[];
export function toDimension(name: string): Dimension | undefined {
  const n = name.trim().replace(/^attribute_/, '').replace(/^pa_/, '');
  return DIMENSION_NAMES.find((d) => DIMENSIONS[d].test(n));
}
