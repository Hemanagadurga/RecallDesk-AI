export const demoCustomers = {
  alice: { displayName: "Alice Morgan", bankId: "recalldesk-demo-alice-morgan" },
  jordan: { displayName: "Jordan Lee", bankId: "recalldesk-demo-jordan-lee" },
  sam: { displayName: "Sam Rivera", bankId: "recalldesk-demo-sam-rivera" },
} as const;

export type DemoCustomerId = keyof typeof demoCustomers;

export function getDemoCustomer(customerId: string) {
  if (!Object.hasOwn(demoCustomers, customerId)) return null;
  return demoCustomers[customerId as DemoCustomerId];
}
