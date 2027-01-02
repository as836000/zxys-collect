-- 0018：服务端测速（2027-01-02 Lin：「通和快的片排前面」）
-- speed_kbps = 播放检测时首个分片的实测吞吐（kbps，可空 = 没测到/速度未知）；check_ms 改存估算起播用时。
-- 不建索引：排序只在已过滤的小结果集上用，加索引反而每次检测更新多 1 写。
ALTER TABLE items ADD COLUMN speed_kbps INTEGER;
