export type BusinessProduct = {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  currency: "USD";
  availability: "in_stock" | "out_of_stock" | "limited";
  specs: Record<string, string>;
};

export const BUSINESS_CATALOGUE_SOURCE = "Demo Business Catalogue";
export const BUSINESS_CATALOGUE_NOTICE = "Demo products for RecallDesk testing only. Not actual customer inventory.";

// Demo business catalogue. Replace with a real product database/feed when available.
export const businessCatalogue: BusinessProduct[] = [
  { id: "rd-1001", name: "RecallDesk Wireless Earbuds", category: "audio", description: "Compact true wireless earbuds with charging case and touch controls.", price: 49.99, currency: "USD", availability: "in_stock", specs: { battery: "24 hours with case", connectivity: "Bluetooth 5.3", waterResistance: "IPX4", microphone: "Dual mic" } },
  { id: "rd-1002", name: "RecallDesk Noise-Cancel Headphones", category: "audio", description: "Over-ear headphones with active noise cancellation for calls and travel.", price: 129.99, currency: "USD", availability: "in_stock", specs: { battery: "30 hours", connectivity: "Bluetooth 5.2 / 3.5mm", noiseCancellation: "Active", microphone: "Built-in" } },
  { id: "rd-1003", name: "RecallDesk Smart Watch Lite", category: "wearables", description: "Fitness-focused smartwatch with notifications and heart-rate tracking.", price: 79.99, currency: "USD", availability: "limited", specs: { battery: "7 days", display: "1.6 inch", waterResistance: "5 ATM", sensors: "Heart rate, SpO2, accelerometer" } },
  { id: "rd-1004", name: "RecallDesk USB-C Charger 30W", category: "accessories", description: "Compact wall charger for phones, tablets, and earbuds.", price: 24.99, currency: "USD", availability: "in_stock", specs: { power: "30W USB-C PD", ports: "1x USB-C", warranty: "1 year" } },
  { id: "rd-1005", name: "RecallDesk Laptop Sleeve 14-inch", category: "accessories", description: "Padded sleeve for 14-inch laptops with accessory pocket.", price: 19.99, currency: "USD", availability: "out_of_stock", specs: { size: "14 inch", material: "Neoprene", pocket: "External zip pocket" } },
];
