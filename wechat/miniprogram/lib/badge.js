function badge(rows, complete = true) {
  const count = rows.filter(row => row.status === 'draft' || row.status === 'active' || row.overdue).length
  const ignore = () => {}
  if (count && wx.setTabBarBadge) wx.setTabBarBadge({ index: 1, text: count > 99 ? '99+' : String(count) + (complete ? '' : '+'), fail: ignore })
  else if (complete && wx.removeTabBarBadge) wx.removeTabBarBadge({ index: 1, fail: ignore })
}
module.exports = { badge }
