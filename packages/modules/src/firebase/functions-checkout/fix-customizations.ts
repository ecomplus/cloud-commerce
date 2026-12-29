import type { Products } from '@cloudcommerce/types';
import type { Item } from '../../types';

type AddToPrice = { type?: 'percentage' | 'fixed', addition: number };
// Generated types are missing fields defined on products and checkout schemas
type ItemCustomization = Exclude<Item['customizations'], undefined>[number] & {
  _id: string,
  option?: { option_id?: string, text: string },
  add_to_price?: AddToPrice,
};
type ProductOption = {
  _id?: string,
  option_id?: string,
  text?: string,
  add_to_price?: AddToPrice,
};
type ProductCustomization = {
  _id: string,
  label?: string,
  options?: ProductOption[] | Record<string, ProductOption>,
  add_to_price?: AddToPrice,
};

const parseOptions = (options: ProductCustomization['options']): ProductOption[] => {
  if (Array.isArray(options)) return options;
  if (!options || typeof options !== 'object') return [];
  // Options may also be saved as object with option IDs as property names
  return Object.entries(options).map(([optionId, option]) => ({
    option_id: optionId,
    ...option,
  }));
};

const findOption = (
  options: ProductCustomization['options'],
  selected: ItemCustomization['option'],
) => {
  if (!selected) return undefined;
  const parsedOptions = parseOptions(options);
  const { option_id: selectedId, text: selectedText } = selected;
  return (selectedId && parsedOptions.find(({ _id, option_id: optionId }) => {
    return optionId === selectedId || _id === selectedId;
  })) || parsedOptions.find(({ text }) => text && text === selectedText);
};

/**
 * Set price additions from the product customization fields (or the chosen option).
 */
export const fixCustomizations = (
  customizations: Exclude<Item['customizations'], undefined>,
  product?: Products,
) => {
  const productFields = (product?.customizations || []) as ProductCustomization[];
  const discountedFields: string[] = [];
  return (customizations as ItemCustomization[]).map((customization) => {
    const { add_to_price: clientAddToPrice, ...fixedCustomization } = customization;
    const { _id, label, option } = customization;
    const field = productFields.find((_field) => _field._id === _id)
      || productFields.find((_field) => label && _field.label === label);
    let addToPrice: AddToPrice | undefined;
    if (field) {
      const fieldOption = findOption(field.options, option);
      addToPrice = fieldOption?.add_to_price || field.add_to_price;
      // Order must show the same field and option being charged
      if (field.label) fixedCustomization.label = field.label;
      if (option && fieldOption?.text) {
        fixedCustomization.option = { ...option, text: fieldOption.text };
      }
    } else if (clientAddToPrice && clientAddToPrice.addition > 0) {
      addToPrice = clientAddToPrice;
    }
    const fieldId = field?._id || _id;
    if (addToPrice && addToPrice.addition < 0) {
      // Apply once per field
      if (discountedFields.includes(fieldId)) addToPrice = undefined;
      else discountedFields.push(fieldId);
    }
    return {
      ...fixedCustomization,
      ...(addToPrice && { add_to_price: addToPrice }),
    };
  }) as Exclude<Item['customizations'], undefined>;
};

export default fixCustomizations;
