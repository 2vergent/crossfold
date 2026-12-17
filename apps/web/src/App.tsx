import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import {
  allocateAsset,
  createAsset,
  createEmployee,
  getAssetHistory,
  getEmployeeAssets,
  listDocuments,
  listAssets,
  listEmployees,
  retryDocument,
  returnAllocation,
  uploadDocument
} from './api';
import type { ActiveAsset, AllocationHistoryItem, Asset, DocumentRecord, Employee } from './api';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

export function App() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [activeAssets, setActiveAssets] = useState<ActiveAsset[]>([]);
  const [history, setHistory] = useState<AllocationHistoryItem[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentSearchInput, setDocumentSearchInput] = useState('');
  const [documentQuery, setDocumentQuery] = useState('');
  const [documentRefreshKey, setDocumentRefreshKey] = useState(0);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [selectedAllocationAssetId, setSelectedAllocationAssetId] = useState('');
  const [selectedHistoryAssetId, setSelectedHistoryAssetId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingActiveAssets, setIsLoadingActiveAssets] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let isCurrent = true;

    async function loadRecords() {
      setLoadError('');

      try {
        const [employeeList, assetList] = await Promise.all([listEmployees(), listAssets()]);

        if (!isCurrent) {
          return;
        }

        setEmployees(employeeList);
        setAssets(assetList);
        setSelectedEmployeeId((current) =>
          employeeList.some((employee) => employee.id === current) ? current : (employeeList[0]?.id ?? '')
        );
        setSelectedAllocationAssetId((current) => {
          const selectedAsset = assetList.find((asset) => asset.id === current);
          return selectedAsset && !selectedAsset.isAllocated
            ? current
            : (assetList.find((asset) => !asset.isAllocated)?.id ?? '');
        });
        setSelectedHistoryAssetId((current) =>
          assetList.some((asset) => asset.id === current) ? current : (assetList[0]?.id ?? '')
        );
      } catch (error) {
        if (isCurrent) {
          setLoadError(errorMessage(error));
        }
      } finally {
        if (isCurrent) {
          setIsLoading(false);
        }
      }
    }

    void loadRecords();

    return () => {
      isCurrent = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    let isCurrent = true;

    if (!selectedEmployeeId) {
      setActiveAssets([]);
      setIsLoadingActiveAssets(false);
      return () => {
        isCurrent = false;
      };
    }

    setIsLoadingActiveAssets(true);

    void getEmployeeAssets(selectedEmployeeId)
      .then((result) => {
        if (isCurrent) {
          setActiveAssets(result);
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setLoadError(errorMessage(error));
        }
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingActiveAssets(false);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [selectedEmployeeId, refreshKey]);

  useEffect(() => {
    let isCurrent = true;

    if (!selectedHistoryAssetId) {
      setHistory([]);
      setIsLoadingHistory(false);
      return () => {
        isCurrent = false;
      };
    }

    setIsLoadingHistory(true);

    void getAssetHistory(selectedHistoryAssetId)
      .then((result) => {
        if (isCurrent) {
          setHistory(result);
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setLoadError(errorMessage(error));
        }
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingHistory(false);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [selectedHistoryAssetId, refreshKey]);

  useEffect(() => {
    let isCurrent = true;
    let pollTimer: number | undefined;
    setIsLoadingDocuments(true);

    void listDocuments(documentQuery)
      .then((result) => {
        if (!isCurrent) {
          return;
        }
        setDocuments(result);
        if (result.some((document) => document.status === 'queued' || document.status === 'processing')) {
          pollTimer = window.setTimeout(() => setDocumentRefreshKey((current) => current + 1), 1500);
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setLoadError(errorMessage(error));
        }
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingDocuments(false);
        }
      });

    return () => {
      isCurrent = false;
      if (pollTimer !== undefined) {
        window.clearTimeout(pollTimer);
      }
    };
  }, [documentQuery, documentRefreshKey]);

  async function handleCreateEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);

    setBusyAction('employee');
    setActionError('');
    setNotice('');

    try {
      const employee = await createEmployee({
        employeeNumber: String(formData.get('employeeNumber') ?? ''),
        firstName: String(formData.get('firstName') ?? ''),
        lastName: String(formData.get('lastName') ?? ''),
        email: String(formData.get('email') ?? '')
      });

      setEmployees((current) => [employee, ...current.filter((item) => item.id !== employee.id)].slice(0, 100));
      setSelectedEmployeeId(employee.id);
      setNotice(`${employee.firstName} ${employee.lastName} was added.`);
      form.reset();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  async function handleCreateAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const serialNumber = String(formData.get('serialNumber') ?? '').trim();

    setBusyAction('asset');
    setActionError('');
    setNotice('');

    try {
      const asset = await createAsset({
        assetTag: String(formData.get('assetTag') ?? ''),
        name: String(formData.get('name') ?? ''),
        category: String(formData.get('category') ?? ''),
        ...(serialNumber ? { serialNumber } : {})
      });

      setAssets((current) => [asset, ...current.filter((item) => item.id !== asset.id)].slice(0, 100));
      setSelectedAllocationAssetId(asset.id);
      setSelectedHistoryAssetId(asset.id);
      setNotice(`${asset.assetTag} was added.`);
      form.reset();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  async function handleUploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('file');
    if (!(file instanceof File) || file.size === 0) {
      setActionError('Choose a non-empty text file to upload.');
      return;
    }

    setBusyAction('document');
    setActionError('');
    setNotice('');
    try {
      await uploadDocument(file);
      setNotice(`${file.name} was uploaded and queued for processing.`);
      setDocumentQuery('');
      setDocumentSearchInput('');
      setDocumentRefreshKey((current) => current + 1);
      form.reset();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  async function handleRetryDocument(document: DocumentRecord) {
    setBusyAction(document.id);
    setActionError('');
    setNotice('');
    try {
      await retryDocument(document.id);
      setNotice(`${document.filename} was queued for another processing attempt.`);
      setDocumentRefreshKey((current) => current + 1);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  function handleSearchDocuments(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDocumentQuery(documentSearchInput.trim());
    setDocumentRefreshKey((current) => current + 1);
  }

  async function handleAllocateAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedAllocationAssetId || !selectedEmployeeId) {
      return;
    }

    const asset = assets.find((item) => item.id === selectedAllocationAssetId);
    const employee = employees.find((item) => item.id === selectedEmployeeId);

    setBusyAction('allocate');
    setActionError('');
    setNotice('');

    try {
      await allocateAsset(selectedAllocationAssetId, selectedEmployeeId);
      setNotice(`${asset?.assetTag ?? 'Asset'} was allocated to ${employee?.firstName ?? 'employee'}.`);
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  async function handleReturnAsset(asset: ActiveAsset) {
    setBusyAction(asset.allocationId);
    setActionError('');
    setNotice('');

    try {
      await returnAllocation(asset.allocationId);
      setNotice(`${asset.assetTag} was returned.`);
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyAction('');
    }
  }

  const availableAssets = assets.filter((asset) => !asset.isAllocated);
  const allocatedCount = assets.filter((asset) => asset.isAllocated).length;

  return (
    <main className="page-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Crossfold · Work Management</p>
          <h1>Asset lifecycle</h1>
          <p className="intro">Register people and equipment, then follow each allocation from handoff to return.</p>
        </div>
        <div className="header-mark" aria-hidden="true">
          <span>CF</span>
        </div>
      </header>

      <section className="summary-grid" aria-label="Current inventory summary">
        <article className="summary-card">
          <span className="summary-label">People</span>
          <strong>{employees.length}</strong>
          <span className="summary-detail">Latest 100 records</span>
        </article>
        <article className="summary-card">
          <span className="summary-label">Assets</span>
          <strong>{assets.length}</strong>
          <span className="summary-detail">Latest 100 records</span>
        </article>
        <article className="summary-card summary-card-accent">
          <span className="summary-label">Allocated</span>
          <strong>{allocatedCount}</strong>
          <span className="summary-detail">Across current inventory</span>
        </article>
      </section>

      {(loadError || actionError || notice) && (
        <div
          className={`message ${actionError || loadError ? 'message-error' : 'message-success'}`}
          role={actionError || loadError ? 'alert' : 'status'}
        >
          {actionError || loadError || notice}
        </div>
      )}

      {isLoading ? (
        <section className="panel loading-panel" aria-live="polite">
          Loading Crossfold records…
        </section>
      ) : (
        <>
          <section className="section-block">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Step 01</p>
                <h2>Set up people and assets</h2>
              </div>
              <p>New records are available immediately in the workflow.</p>
            </div>

            <div className="two-column-grid">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">Work Management</p>
                    <h3>Add an employee</h3>
                  </div>
                  <span className="panel-index">01</span>
                </div>
                <form className="form-stack" onSubmit={handleCreateEmployee}>
                  <div className="form-grid">
                    <label>
                      Employee number
                      <input name="employeeNumber" autoComplete="off" maxLength={64} required />
                    </label>
                    <label>
                      Email
                      <input name="email" type="email" autoComplete="email" maxLength={320} required />
                    </label>
                    <label>
                      First name
                      <input name="firstName" autoComplete="given-name" maxLength={100} required />
                    </label>
                    <label>
                      Last name
                      <input name="lastName" autoComplete="family-name" maxLength={100} required />
                    </label>
                  </div>
                  <button className="button button-primary" type="submit" disabled={busyAction === 'employee'}>
                    {busyAction === 'employee' ? 'Saving…' : 'Add employee'}
                  </button>
                </form>
                <div className="list-heading">
                  <h4>Recent employees</h4>
                  <span>{employees.length}</span>
                </div>
                {employees.length === 0 ? (
                  <p className="empty-state">No employees yet. Add the first person above.</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Employee</th>
                          <th>Number</th>
                        </tr>
                      </thead>
                      <tbody>
                        {employees.slice(0, 5).map((employee) => (
                          <tr key={employee.id}>
                            <td>
                              <strong>{employee.firstName} {employee.lastName}</strong>
                              <small>{employee.email}</small>
                            </td>
                            <td>{employee.employeeNumber}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">Asset Management</p>
                    <h3>Register an asset</h3>
                  </div>
                  <span className="panel-index">02</span>
                </div>
                <form className="form-stack" onSubmit={handleCreateAsset}>
                  <div className="form-grid">
                    <label>
                      Asset tag
                      <input name="assetTag" autoComplete="off" maxLength={64} required />
                    </label>
                    <label>
                      Category
                      <input name="category" placeholder="Laptop, monitor…" maxLength={80} required />
                    </label>
                    <label>
                      Asset name
                      <input name="name" placeholder="ThinkPad T14" maxLength={120} required />
                    </label>
                    <label>
                      Serial number <span className="optional-label">Optional</span>
                      <input name="serialNumber" autoComplete="off" maxLength={120} />
                    </label>
                  </div>
                  <button className="button button-primary" type="submit" disabled={busyAction === 'asset'}>
                    {busyAction === 'asset' ? 'Saving…' : 'Register asset'}
                  </button>
                </form>
                <div className="list-heading">
                  <h4>Recent assets</h4>
                  <span>{assets.length}</span>
                </div>
                {assets.length === 0 ? (
                  <p className="empty-state">No assets yet. Register the first asset above.</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Asset</th>
                          <th>Availability</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assets.slice(0, 5).map((asset) => (
                          <tr key={asset.id}>
                            <td>
                              <strong>{asset.assetTag}</strong>
                              <small>{asset.name} · {asset.category}</small>
                            </td>
                            <td>
                              <span className={`status-pill ${asset.isAllocated ? 'status-assigned' : 'status-available'}`}>
                                {asset.isAllocated ? 'Allocated' : 'Available'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>
            </div>
          </section>

          <section className="section-block">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Step 02</p>
                <h2>Make an allocation</h2>
              </div>
              <p>Each asset can have only one active allocation at a time.</p>
            </div>

            <article className="panel allocation-panel">
              <form className="allocation-form" onSubmit={handleAllocateAsset}>
                <label>
                  Employee
                  <select value={selectedEmployeeId} onChange={(event) => setSelectedEmployeeId(event.target.value)} required>
                    <option value="">Choose an employee</option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.firstName} {employee.lastName} · {employee.employeeNumber}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Available asset
                  <select value={selectedAllocationAssetId} onChange={(event) => setSelectedAllocationAssetId(event.target.value)} required>
                    <option value="">Choose an available asset</option>
                    {availableAssets.map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.assetTag} · {asset.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="button button-dark"
                  type="submit"
                  disabled={busyAction === 'allocate' || !selectedEmployeeId || availableAssets.length === 0}
                >
                  {busyAction === 'allocate' ? 'Allocating…' : 'Allocate asset'}
                  <span aria-hidden="true">→</span>
                </button>
              </form>
              {(employees.length === 0 || availableAssets.length === 0) && (
                <p className="helper-text">
                  {employees.length === 0
                    ? 'Add an employee before starting an allocation.'
                    : 'Register an asset, or return an allocated one, to continue.'}
                </p>
              )}
            </article>
          </section>

          <section className="two-column-grid section-block">
            <article className="panel">
              <div className="section-heading compact-heading">
                <div>
                  <p className="eyebrow">Step 03</p>
                  <h2>Current allocations</h2>
                </div>
              </div>
              <label className="select-field">
                View employee
                <select value={selectedEmployeeId} onChange={(event) => setSelectedEmployeeId(event.target.value)}>
                  <option value="">Choose an employee</option>
                  {employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.firstName} {employee.lastName} · {employee.employeeNumber}
                    </option>
                  ))}
                </select>
              </label>
              {isLoadingActiveAssets ? (
                <p className="empty-state">Loading current allocations…</p>
              ) : activeAssets.length === 0 ? (
                <p className="empty-state">No active assets for this employee.</p>
              ) : (
                <div className="allocation-list">
                  {activeAssets.map((asset) => (
                    <div className="allocation-row" key={asset.allocationId}>
                      <div className="asset-monogram" aria-hidden="true">{asset.category.slice(0, 1).toUpperCase()}</div>
                      <div className="allocation-copy">
                        <strong>{asset.assetTag} · {asset.name}</strong>
                        <span>Since {formatDate(asset.allocatedAt)}</span>
                      </div>
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => void handleReturnAsset(asset)}
                        disabled={busyAction === asset.allocationId}
                      >
                        {busyAction === asset.allocationId ? 'Returning…' : 'Return'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </article>

            <article className="panel">
              <div className="section-heading compact-heading">
                <div>
                  <p className="eyebrow">Step 04</p>
                  <h2>Allocation history</h2>
                </div>
              </div>
              <label className="select-field">
                View asset
                <select value={selectedHistoryAssetId} onChange={(event) => setSelectedHistoryAssetId(event.target.value)}>
                  <option value="">Choose an asset</option>
                  {assets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.assetTag} · {asset.name}
                    </option>
                  ))}
                </select>
              </label>
              {isLoadingHistory ? (
                <p className="empty-state">Loading history…</p>
              ) : history.length === 0 ? (
                <p className="empty-state">No allocation history for this asset yet.</p>
              ) : (
                <ol className="history-list">
                  {history.map((item) => (
                    <li key={item.id}>
                      <span className={`history-dot ${item.returnedAt ? '' : 'history-dot-active'}`} aria-hidden="true" />
                      <div>
                        <strong>{item.returnedAt ? 'Returned' : 'Currently allocated'}</strong>
                        <span>Employee {item.employeeNumber}</span>
                        <small>Started {formatDate(item.allocatedAt)}</small>
                        {item.returnedAt && <small>Returned {formatDate(item.returnedAt)}</small>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          </section>
        </>
      )}

      <section className="section-block">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Document Processing</p>
            <h2>Upload and search text documents</h2>
          </div>
          <p>Uploads are stored separately, processed in the background, and searchable when complete.</p>
        </div>

        <article className="panel document-panel">
          <form className="document-upload-form" onSubmit={handleUploadDocument}>
            <label>
              Plain text file · maximum 25 MB
              <input name="file" type="file" accept=".txt,text/plain" required />
            </label>
            <button className="button button-primary" type="submit" disabled={busyAction === 'document'}>
              {busyAction === 'document' ? 'Uploading…' : 'Upload document'}
            </button>
          </form>

          <form className="document-search-form" onSubmit={handleSearchDocuments}>
            <label>
              Search processed text
              <input
                value={documentSearchInput}
                onChange={(event) => setDocumentSearchInput(event.target.value)}
                maxLength={200}
                placeholder="Search document contents"
              />
            </label>
            <button className="button button-secondary" type="submit">Search</button>
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setDocumentRefreshKey((current) => current + 1)}
            >
              Refresh
            </button>
          </form>

          {isLoadingDocuments ? (
            <p className="empty-state">Loading documents…</p>
          ) : documents.length === 0 ? (
            <p className="empty-state">
              {documentQuery ? 'No processed documents match that search.' : 'No documents yet. Upload a text file to begin.'}
            </p>
          ) : (
            <div className="document-list">
              {documents.map((document) => (
                <article className="document-row" key={document.id}>
                  <div className="document-copy">
                    <div className="document-title-row">
                      <strong>{document.filename}</strong>
                      <span className={`document-status document-status-${document.status}`}>
                        {document.status}
                      </span>
                    </div>
                    <small>Added {formatDate(document.createdAt)}</small>
                    {document.status === 'processed' && (
                      <>
                        <small>{document.wordCount ?? 0} words</small>
                        {document.preview && <p className="document-preview">{document.preview}</p>}
                      </>
                    )}
                    {document.status === 'failed' && (
                      <small className="document-error">{document.lastError || 'Processing failed.'}</small>
                    )}
                  </div>
                  {document.status === 'failed' && (
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => void handleRetryDocument(document)}
                      disabled={busyAction === document.id}
                    >
                      {busyAction === document.id ? 'Retrying…' : 'Retry'}
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </article>
      </section>

      <footer className="page-footer">
        <span>Crossfold · First workflow</span>
        <span>Work Management API</span>
      </footer>
    </main>
  );
}
