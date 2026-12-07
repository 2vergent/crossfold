export interface Employee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  createdAt: string;
}

export interface Asset {
  id: string;
  assetTag: string;
  name: string;
  category: string;
  serialNumber: string | null;
  createdAt: string;
  isAllocated: boolean;
  allocatedToEmployeeId: string | null;
}

export interface ActiveAsset {
  assetId: string;
  assetTag: string;
  name: string;
  category: string;
  allocationId: string;
  allocatedAt: string;
}

export interface AllocationHistoryItem {
  id: string;
  employeeId: string;
  employeeNumber: string;
  allocatedAt: string;
  returnedAt: string | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers
    }
  });

  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${response.status}).`;

    throw new Error(message);
  }

  return response.json() as Promise<T>;
}

export async function listEmployees(): Promise<Employee[]> {
  const result = await request<{ employees: Employee[] }>('/api/v1/employees');
  return result.employees;
}

export async function createEmployee(input: {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
}): Promise<Employee> {
  return request<Employee>('/api/v1/employees', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function listAssets(): Promise<Asset[]> {
  const result = await request<{ assets: Asset[] }>('/api/v1/assets');
  return result.assets;
}

export async function createAsset(input: {
  assetTag: string;
  name: string;
  category: string;
  serialNumber?: string;
}): Promise<Asset> {
  return request<Asset>('/api/v1/assets', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function allocateAsset(assetId: string, employeeId: string): Promise<void> {
  await request(`/api/v1/assets/${assetId}/allocations`, {
    method: 'POST',
    body: JSON.stringify({ employeeId })
  });
}

export async function returnAllocation(allocationId: string): Promise<void> {
  await request(`/api/v1/allocations/${allocationId}/return`, { method: 'POST' });
}

export async function getEmployeeAssets(employeeId: string): Promise<ActiveAsset[]> {
  const result = await request<{ employeeId: string; assets: ActiveAsset[] }>(
    `/api/v1/employees/${employeeId}/assets`
  );
  return result.assets;
}

export async function getAssetHistory(assetId: string): Promise<AllocationHistoryItem[]> {
  const result = await request<{ assetId: string; allocations: AllocationHistoryItem[] }>(
    `/api/v1/assets/${assetId}/allocations`
  );
  return result.allocations;
}
