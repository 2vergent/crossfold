import type { FastifyInstance } from 'fastify';

import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { ApiError, isUniqueViolation } from '../../errors.js';

interface CreateAssetBody {
  assetTag: string;
  name: string;
  category: string;
  serialNumber?: string;
}

interface AssetRow {
  id: string;
  assetTag: string;
  name: string;
  category: string;
  serialNumber: string | null;
  createdAt: Date;
  isAllocated?: boolean;
  allocatedToEmployeeId?: string | null;
}

interface IdParams {
  assetId: string;
}

interface EmployeeIdParams {
  employeeId: string;
}

interface AllocationIdParams {
  allocationId: string;
}

interface AllocateAssetBody {
  employeeId: string;
}

interface AllocationRow {
  id: string;
  assetId: string;
  employeeId: string;
  allocatedAt: Date;
  returnedAt: Date | null;
}

const uuidSchema = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
};

const assetIdParamsSchema = {
  type: 'object',
  required: ['assetId'],
  properties: { assetId: uuidSchema }
};

const employeeIdParamsSchema = {
  type: 'object',
  required: ['employeeId'],
  properties: { employeeId: uuidSchema }
};

const allocationIdParamsSchema = {
  type: 'object',
  required: ['allocationId'],
  properties: { allocationId: uuidSchema }
};

const assetColumns = `
  a.id,
  a.asset_tag AS "assetTag",
  a.name,
  a.category,
  a.serial_number AS "serialNumber",
  a.created_at AS "createdAt"
`;

export function registerAssetRoutes(app: FastifyInstance): void {
  app.get('/api/v1/assets', async () => {
    const result = await pool.query<AssetRow>(`
      SELECT
        ${assetColumns},
        (active_allocation.id IS NOT NULL) AS "isAllocated",
        active_allocation.employee_id AS "allocatedToEmployeeId"
      FROM assets a
      LEFT JOIN LATERAL (
        SELECT id, employee_id
        FROM asset_allocations
        WHERE asset_id = a.id AND returned_at IS NULL
      ) active_allocation ON true
      ORDER BY a.created_at DESC, a.asset_tag ASC
      LIMIT 100
    `);

    return { assets: result.rows };
  });

  app.post<{ Body: CreateAssetBody }>(
    '/api/v1/assets',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['assetTag', 'name', 'category'],
          properties: {
            assetTag: { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' },
            name: { type: 'string', minLength: 1, maxLength: 120, pattern: '\\S' },
            category: { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' },
            serialNumber: { type: 'string', maxLength: 120 }
          }
        }
      }
    },
    async (request, reply) => {
      const body = request.body;

      try {
        const result = await pool.query<AssetRow>(
          `
            INSERT INTO assets (asset_tag, name, category, serial_number)
            VALUES ($1, $2, $3, $4)
            RETURNING
              id,
              asset_tag AS "assetTag",
              name,
              category,
              serial_number AS "serialNumber",
              created_at AS "createdAt"
          `,
          [
            body.assetTag.trim(),
            body.name.trim(),
            body.category.trim(),
            body.serialNumber?.trim() || null
          ]
        );

        return reply.code(201).send({ ...result.rows[0], isAllocated: false });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ApiError(409, 'An asset with that tag or serial number already exists.');
        }

        throw error;
      }
    }
  );

  app.get<{ Params: IdParams }>(
    '/api/v1/assets/:assetId',
    { schema: { params: assetIdParamsSchema } },
    async (request) => {
      const result = await pool.query<AssetRow>(
        `
          SELECT
            ${assetColumns},
            (active_allocation.id IS NOT NULL) AS "isAllocated",
            active_allocation.employee_id AS "allocatedToEmployeeId"
          FROM assets a
          LEFT JOIN LATERAL (
            SELECT id, employee_id
            FROM asset_allocations
            WHERE asset_id = a.id AND returned_at IS NULL
          ) active_allocation ON true
          WHERE a.id = $1
        `,
        [request.params.assetId]
      );
      const asset = result.rows[0];

      if (!asset) {
        throw new ApiError(404, 'Asset not found.');
      }

      return asset;
    }
  );

  app.post<{ Params: IdParams; Body: AllocateAssetBody }>(
    '/api/v1/assets/:assetId/allocations',
    {
      schema: {
        params: assetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['employeeId'],
          properties: { employeeId: uuidSchema }
        }
      }
    },
    async (request, reply) => {
      try {
        const allocation = await withTransaction(async (client) => {
          const asset = await client.query('SELECT id FROM assets WHERE id = $1 FOR UPDATE', [request.params.assetId]);

          if (asset.rows.length === 0) {
            throw new ApiError(404, 'Asset not found.');
          }

          const employee = await client.query('SELECT id FROM employees WHERE id = $1', [request.body.employeeId]);

          if (employee.rows.length === 0) {
            throw new ApiError(404, 'Employee not found.');
          }

          const activeAllocation = await client.query(
            'SELECT id FROM asset_allocations WHERE asset_id = $1 AND returned_at IS NULL',
            [request.params.assetId]
          );

          if (activeAllocation.rows.length > 0) {
            throw new ApiError(409, 'Asset is already allocated.');
          }

          const result = await client.query<AllocationRow>(
            `
              INSERT INTO asset_allocations (asset_id, employee_id)
              VALUES ($1, $2)
              RETURNING
                id,
                asset_id AS "assetId",
                employee_id AS "employeeId",
                allocated_at AS "allocatedAt",
                returned_at AS "returnedAt"
            `,
            [request.params.assetId, request.body.employeeId]
          );
          const created = result.rows[0];

          if (!created) {
            throw new Error('Allocation insert returned no row.');
          }

          await client.query(
            `
              INSERT INTO audit_events (event_type, entity_type, entity_id, details)
              VALUES ('asset.allocated', 'asset_allocation', $1, $2)
            `,
            [created.id, { assetId: created.assetId, employeeId: created.employeeId }]
          );

          return created;
        });

        return reply.code(201).send(allocation);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ApiError(409, 'Asset is already allocated.');
        }

        throw error;
      }
    }
  );

  app.post<{ Params: AllocationIdParams }>(
    '/api/v1/allocations/:allocationId/return',
    { schema: { params: allocationIdParamsSchema } },
    async (request) => {
      return withTransaction(async (client) => {
        const allocationResult = await client.query<AllocationRow>(
          `
            SELECT
              id,
              asset_id AS "assetId",
              employee_id AS "employeeId",
              allocated_at AS "allocatedAt",
              returned_at AS "returnedAt"
            FROM asset_allocations
            WHERE id = $1
            FOR UPDATE
          `,
          [request.params.allocationId]
        );
        const allocation = allocationResult.rows[0];

        if (!allocation) {
          throw new ApiError(404, 'Allocation not found.');
        }

        if (allocation.returnedAt) {
          throw new ApiError(409, 'Allocation has already been returned.');
        }

        const returnedResult = await client.query<AllocationRow>(
          `
            UPDATE asset_allocations
            SET returned_at = now()
            WHERE id = $1
            RETURNING
              id,
              asset_id AS "assetId",
              employee_id AS "employeeId",
              allocated_at AS "allocatedAt",
              returned_at AS "returnedAt"
          `,
          [allocation.id]
        );
        const returned = returnedResult.rows[0];

        if (!returned) {
          throw new Error('Allocation update returned no row.');
        }

        await client.query(
          `
            INSERT INTO audit_events (event_type, entity_type, entity_id, details)
            VALUES ('asset.returned', 'asset_allocation', $1, $2)
          `,
          [returned.id, { assetId: returned.assetId, employeeId: returned.employeeId }]
        );

        return returned;
      });
    }
  );

  app.get<{ Params: EmployeeIdParams }>(
    '/api/v1/employees/:employeeId/assets',
    { schema: { params: employeeIdParamsSchema } },
    async (request) => {
      const employee = await pool.query('SELECT id FROM employees WHERE id = $1', [request.params.employeeId]);

      if (employee.rows.length === 0) {
        throw new ApiError(404, 'Employee not found.');
      }

      const assets = await pool.query(
        `
          SELECT
            a.id AS "assetId",
            a.asset_tag AS "assetTag",
            a.name,
            a.category,
            aa.id AS "allocationId",
            aa.allocated_at AS "allocatedAt"
          FROM asset_allocations aa
          JOIN assets a ON a.id = aa.asset_id
          WHERE aa.employee_id = $1 AND aa.returned_at IS NULL
          ORDER BY aa.allocated_at DESC
        `,
        [request.params.employeeId]
      );

      return { employeeId: request.params.employeeId, assets: assets.rows };
    }
  );

  app.get<{ Params: IdParams }>(
    '/api/v1/assets/:assetId/allocations',
    { schema: { params: assetIdParamsSchema } },
    async (request) => {
      const asset = await pool.query('SELECT id FROM assets WHERE id = $1', [request.params.assetId]);

      if (asset.rows.length === 0) {
        throw new ApiError(404, 'Asset not found.');
      }

      const allocations = await pool.query(
        `
          SELECT
            aa.id,
            aa.employee_id AS "employeeId",
            e.employee_number AS "employeeNumber",
            aa.allocated_at AS "allocatedAt",
            aa.returned_at AS "returnedAt"
          FROM asset_allocations aa
          JOIN employees e ON e.id = aa.employee_id
          WHERE aa.asset_id = $1
          ORDER BY aa.allocated_at DESC
        `,
        [request.params.assetId]
      );

      return { assetId: request.params.assetId, allocations: allocations.rows };
    }
  );
}
